// SQLite 存储基础设施，镜像 docs/design/research-assistant-architecture-v0.2.md §7.4 与 §8.3：
//   - 每个连接必须开启并核验 foreign_keys（T1：SQLite 不因 schema 声明了外键就自动保证
//     本连接执行它），openDatabase 通过 PRAGMA 回读强制确认；
//   - SQLite 写入使用短事务（BEGIN IMMEDIATE → fn → COMMIT）并处理 SQLITE_BUSY：
//     有界指数退避重试，超限抛 ResearchCoreError（code=STORAGE_BUSY，retryable=true，
//     §8.3：允许按同一语义原样重试）；
//   - 运行时零新依赖：只使用 Node 内置 node:sqlite（DatabaseSync，自 v22.5 起可用；
//     本文件已在 Node v26.5.1 验证）。
//
// 范围边界（避免把未实现的检查写成已保证，见 §10 与附录 B）：
//   - 本文件不含任何 DDL 与业务表定义（见 src/schema.ts），不含业务服务（见 src/sources.ts）；
//   - 模型调用、网页获取和解析不在写事务里（§7.4）；本模块无网络调用，调用方必须把
//     网络与解析等长耗时工作放在 withTransaction 之外；
//   - PRAGMA 配置失败（如 WAL 不可用）属于环境/编程错误，抛普通 Error；
//     §8.3 的 11 个错误码是业务语义，不在此复用。

import { DatabaseSync } from 'node:sqlite';

import { ResearchCoreError, STORAGE_BUSY } from './errors.ts';

/** openDatabase 的可选项。 */
export interface OpenDatabaseOptions {
  /**
   * busy_timeout（毫秒），SQLite 等待写锁释放的上限。默认 2000ms（§7.4 短事务 +
   * SQLITE_BUSY 处理的默认等待窗口）；繁忙重试的上层退避见 withTransaction。
   */
  busyTimeoutMs?: number;
}

/** 默认 busy_timeout：2000ms。 */
export const DEFAULT_BUSY_TIMEOUT_MS = 2000;

/** 判断一个错误是否为 SQLite 的 SQLITE_BUSY（主错误码 5；扩展码 261/517/773 等同属 BUSY 族）。 */
function isSqliteBusyError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const err = error as { errcode?: unknown; code?: unknown; message?: unknown };
  // node:sqlite 的 SQLite 层错误形如 { code: 'ERR_SQLITE_ERROR', errcode: <数字>, ... }。
  if (typeof err.errcode === 'number' && (err.errcode & 0xff) === 5 /* SQLITE_BUSY */) {
    return true;
  }
  // 兜底：不同 Node 版本间错误形状可能变化，按 C 层文案识别。
  return typeof err.message === 'string' && /database is locked|database is busy/i.test(err.message);
}

/**
 * 读回并核验 PRAGMA foreign_keys === 1（v0.2 §7.4 引用 T1：连接级开关必须回读确认）。
 * 通过返回 true；未开启时抛 Error（配置错误不是 §8.3 业务错误码，不用 ResearchCoreError）。
 */
export function assertForeignKeysOn(db: DatabaseSync): true {
  const row = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
  if (!row || row.foreign_keys !== 1) {
    throw new Error(
      `PRAGMA foreign_keys 回读为 ${row ? String(row.foreign_keys) : 'undefined'}，期望 1：` +
        '本连接未启用外键约束，禁止用于业务写入（v0.2 §7.4 / T1）',
    );
  }
  return true;
}

/**
 * 打开一个业务写入可用的 SQLite 连接：
 *   1. journal_mode = WAL（回读确认为 'wal'，失败即抛错，避免把回退当成已生效）；
 *   2. busy_timeout = busyTimeoutMs（默认 2000，回读确认为同值）；
 *   3. foreign_keys = ON 并回读核验为 1（assertForeignKeysOn）。
 * 任一步失败会关闭连接后抛普通 Error（环境/配置错误）。schema 初始化由调用方
 * 调用 src/schema.ts 的 initializeSchema 完成，本函数不建表。
 */
export function openDatabase(path: string, options: OpenDatabaseOptions = {}): DatabaseSync {
  const busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode = WAL;`);
    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    if (!journal || journal.journal_mode !== 'wal') {
      throw new Error(
        `PRAGMA journal_mode 回读为 ${journal ? String(journal.journal_mode) : 'undefined'}，期望 wal：` +
          'WAL 未生效，按设计拒绝在该连接上提供业务写入',
      );
    }
    db.exec(`PRAGMA busy_timeout = ${Math.floor(busyTimeoutMs)};`);
    const busy = db.prepare('PRAGMA busy_timeout').get() as { timeout?: number } | undefined;
    if (!busy || busy.timeout !== Math.floor(busyTimeoutMs)) {
      throw new Error(
        `PRAGMA busy_timeout 回读为 ${busy ? String(busy.timeout) : 'undefined'}，期望 ${Math.floor(busyTimeoutMs)}`,
      );
    }
    db.exec('PRAGMA foreign_keys = ON;');
    assertForeignKeysOn(db);
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // 关闭失败不再掩盖原始错误。
    }
    throw error;
  }
}

/** withTransaction 的重试选项。 */
export interface TransactionOptions {
  /** 最大尝试次数（含首次）。默认 3。 */
  maxAttempts?: number;
  /** 首次重试前的退避毫秒数；后续按指数（×2）递增。默认 25（即 25ms、50ms）。 */
  initialBackoffMs?: number;
}

/** 有限指数退避的 sleep。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 在单个短事务中执行 fn：BEGIN IMMEDIATE → fn() → COMMIT；任一步出错则 ROLLBACK。
 *
 * - SQLITE_BUSY：按有界指数退避整体重试（fn 会被重新执行，调用方传入的 fn 必须可重放，
 *   且不得包含模型调用、网页获取、解析等长耗时工作——§7.4：这些不在写事务里）。
 *   超过 maxAttempts 仍繁忙时抛 ResearchCoreError（code=STORAGE_BUSY，retryable=true，
 *   §8.3：允许按同一语义原样重试），details 只含尝试次数等可公开数值。
 * - 其他错误：ROLLBACK 后原样抛出，不做包装。
 * - 嵌套调用（事务内再开事务）直接抛 Error，避免 SQLite 报出难定位的底层错误。
 *
 * 注意 fn 支持返回 Promise；COMMIT 只在 fn 的结果（含异步）完成后执行。
 */
export async function withTransaction<T>(
  db: DatabaseSync,
  fn: () => T | Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const initialBackoffMs = Math.max(0, options.initialBackoffMs ?? 25);
  if (db.isTransaction) {
    throw new Error('withTransaction 不允许嵌套：事务内不得再开启事务（§7.4 短事务边界）');
  }
  let lastBusyError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let inTransaction = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      inTransaction = true;
      const result = await fn();
      db.exec('COMMIT');
      inTransaction = false;
      return result;
    } catch (error) {
      if (inTransaction) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // 事务可能已因语句失败自动结束；忽略 ROLLBACK 的后续错误。
        }
      }
      if (isSqliteBusyError(error)) {
        lastBusyError = error;
        if (attempt < maxAttempts) {
          await sleep(initialBackoffMs * 2 ** (attempt - 1));
          continue;
        }
        throw new ResearchCoreError(STORAGE_BUSY, '写事务在有界退避重试后仍不可获得（SQLITE_BUSY）', {
          details: { attempts: maxAttempts },
        });
      }
      throw error;
    }
  }
  // 理论不可达（循环内要么返回要么抛出）；保险起见按 STORAGE_BUSY 处理。
  throw new ResearchCoreError(STORAGE_BUSY, '写事务不可获得（SQLITE_BUSY）', {
    details: { attempts: maxAttempts, last_error: String(lastBusyError) },
  });
}
