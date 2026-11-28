// 内容对象库（v0.2 §3.1/§3.2/§7.4）：按项目隔离的原始字节对象目录 + ContentObject 登记。
//   - 对象地址只由宿主解析：object_id 是不透明 ID，磁盘路径由本模块按
//     <objectsRoot>/<project_id>/objects/<sha256hex> 解析，不对外暴露可猜测路径（§3.2、A20）。
//   - 项目内按原始字节 hash 去重；不做跨项目物理共享（§3.2 首版边界），
//     跨项目导入同一资料建立新的项目对象身份。
//   - §7.4/A21：文件先写临时对象并校验，再登记可见状态；临时对象不可见，
//     工作进程落盘后、登记前崩溃的遗留可清理（cleanupTempObjects）。
//
// 事务与 I/O 边界（§7.4 短事务）：文件写入、原子改名与复核不持有数据库写事务；
// 数据库登记只用一个短事务（putContentObject 内两次：登记 temporary 行 → markVisible）。
// 本模块无网络调用：模型调用、网页获取和解析属于调用方/工作进程，不在写事务里。

import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

import type { DatabaseSync } from 'node:sqlite';

import { withTransaction } from './storage.ts';

/** 宿主/服务生成的不透明 ID：前缀 + UUID（§3.1：来源、版本、对象 ID 均不可由模型指定）。 */
function generateId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

/** ISO 8601 时间戳（UTC）。 */
function nowIso(): string {
  return new Date().toISOString();
}

/** 计算原始字节的 SHA-256（十六进制小写）。内容按原始字节计算 hash（§3.1）。 */
function sha256OfBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 对象目录：<objectsRoot>/<project_id>/objects（按项目隔离，§3.2）。 */
function objectsDirFor(objectsRoot: string, projectId: string): string {
  return join(objectsRoot, projectId, 'objects');
}

/** 对象文件路径：以原始字节 hash 命名（路径是磁盘布局，不是访问凭证，§3.2）。 */
function objectFilePathFor(objectsRoot: string, projectId: string, sha256: string): string {
  return join(objectsDirFor(objectsRoot, projectId), sha256);
}

/** 临时文件命名：final 名称 + . + UUID + .tmp；cleanupTempObjects 只清理 *.tmp。 */
const TMP_SUFFIX = '.tmp';

/** ContentObject 行的读取镜像（object-dictionary.md §1.5 + created_at 最小补充列）。 */
export interface ContentObjectSummary {
  object_id: string;
  project_id: string;
  sha256: string;
  byte_length: number;
  media_type: string;
  object_state: 'temporary' | 'visible' | 'deleted';
  created_at: string;
}

/** putContentObject 的结果。 */
export interface PutContentObjectResult extends ContentObjectSummary {
  /** true = 项目内同原始字节 hash 的对象与行被复用（§3.2 项目内去重）。 */
  reused: boolean;
}

function assertNonEmpty(value: string, name: string): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${name} 必须是非空字符串`);
  }
}

/** 落盘单个临时文件（write + fsync，返回临时路径）。 */
function writeTempFile(objectsDir: string, sha256: string, bytes: Uint8Array): string {
  const tmpPath = join(objectsDir, `${sha256}.${randomUUID()}${TMP_SUFFIX}`);
  const fd = openSync(tmpPath, 'w');
  try {
    writeSync(fd, bytes);
    fsyncSync(fd); // 尽力落盘；目录级 fsync 在 Windows 上不可移植，不追求崩溃完全一致
  } finally {
    closeSync(fd);
  }
  return tmpPath;
}

/**
 * 写入内容对象并登记（§7.4：先写临时对象并校验，再登记可见状态）：
 *   1. 计算原始字节 sha256/byte_length；
 *   2. 目标文件不存在时写临时文件并原子改名（Windows 上先检查目标不存在再 rename；
 *      并发竞态下目标已存在即同 hash 内容，直接接受）；
 *   3. 短事务内按 (project_id, sha256) 找/登记 ContentObject 行，state='temporary'
 *      （重复导入复用既有行与文件，不重复登记）；
 *   4. 复核：重读最终文件，核对 hash 与大小（失败抛 Error，行保持 temporary 不可见）；
 *   5. markVisible 登记可见状态。
 * 失败时可能留下：temporary 行（不可见、重试可去重）或 *.tmp 遗留文件
 * （cleanupTempObjects 可清理）——正是 A21 允许的中间态。
 */
export async function putContentObject(
  db: DatabaseSync,
  objectsRoot: string,
  projectId: string,
  bytes: Uint8Array,
  mediaType: string,
): Promise<PutContentObjectResult> {
  assertNonEmpty(projectId, 'project_id');
  assertNonEmpty(mediaType, 'media_type');
  if (!(bytes instanceof Uint8Array)) {
    throw new Error('bytes 必须是 Uint8Array（原始字节）');
  }
  const sha256 = sha256OfBytes(bytes);
  const byteLength = bytes.byteLength;

  // -- 文件落盘（不持有写事务）------------------------------------------
  const objectsDir = objectsDirFor(objectsRoot, projectId);
  mkdirSync(objectsDir, { recursive: true });
  const finalPath = objectFilePathFor(objectsRoot, projectId, sha256);
  if (!existsSync(finalPath)) {
    const tmpPath = writeTempFile(objectsDir, sha256, bytes);
    try {
      renameSync(tmpPath, finalPath);
    } catch (error) {
      // Windows 上目标可能已被并发写入创建；目标存在即同 hash 内容，接受。
      if (!existsSync(finalPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // 清理失败不掩盖原始错误
        }
        throw error;
      }
      try {
        unlinkSync(tmpPath);
      } catch {
        // 同上
      }
    }
  }

  // -- 登记 ContentObject 行（短事务，state='temporary'）-----------------
  const registered = await withTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT object_id, project_id, sha256, byte_length, media_type, object_state, created_at
           FROM content_object WHERE project_id = ? AND sha256 = ?`,
      )
      .get(projectId, sha256) as ContentObjectSummary | undefined;
    if (existing) {
      return { row: existing, reused: true };
    }
    const objectId = generateId('obj');
    db.prepare(
      `INSERT INTO content_object (project_id, object_id, sha256, byte_length, media_type,
                                   object_state, created_at)
       VALUES (?, ?, ?, ?, ?, 'temporary', ?)`,
    ).run(projectId, objectId, sha256, byteLength, mediaType, nowIso());
    const row = db
      .prepare(
        `SELECT object_id, project_id, sha256, byte_length, media_type, object_state, created_at
           FROM content_object WHERE project_id = ? AND object_id = ?`,
      )
      .get(projectId, objectId) as unknown as ContentObjectSummary;
    return { row, reused: false };
  });

  // -- 复核 hash 与大小（§7.4：校验通过才登记可见状态）--------------------
  const onDisk = readFileSync(finalPath);
  if (sha256OfBytes(onDisk) !== sha256 || onDisk.byteLength !== byteLength) {
    throw new Error(
      `内容对象复核失败：磁盘文件与登记的 sha256/byte_length 不一致（object_id=${registered.row.object_id}）`,
    );
  }

  // -- 登记可见状态 ------------------------------------------------------
  await markVisible(db, projectId, registered.row.object_id);

  return { ...registered.row, object_state: 'visible', reused: registered.reused };
}

/**
 * 将 temporary 的内容对象登记为可见（§7.4：文件先写临时对象并校验，再登记可见状态）。
 * 幂等：已是 visible 时成功返回；行不存在或处于 deleted 状态时抛 Error。
 */
export async function markVisible(
  db: DatabaseSync,
  projectId: string,
  objectId: string,
): Promise<void> {
  assertNonEmpty(projectId, 'project_id');
  assertNonEmpty(objectId, 'object_id');
  await withTransaction(db, () => {
    const result = db
      .prepare(
        `UPDATE content_object SET object_state = 'visible'
          WHERE project_id = ? AND object_id = ? AND object_state = 'temporary'`,
      )
      .run(projectId, objectId);
    if (Number(result.changes) === 1) {
      return;
    }
    const row = db
      .prepare(
        `SELECT object_state FROM content_object WHERE project_id = ? AND object_id = ?`,
      )
      .get(projectId, objectId) as { object_state: string } | undefined;
    if (!row) {
      throw new Error(`内容对象不存在：project_id=${projectId}, object_id=${objectId}`);
    }
    if (row.object_state !== 'visible') {
      throw new Error(
        `内容对象状态为 ${row.object_state}，不允许直接登记可见（object_id=${objectId}）`,
      );
    }
    // 已是 visible：幂等成功
  });
}

/**
 * 列出项目内可见（visible）的内容对象（§7.4/A21：temporary 不可见）。
 * 只读，不开启写事务。按登记时间与 ID 排序，保证结果确定。
 */
export function listVisibleContentObjects(
  db: DatabaseSync,
  projectId: string,
): ContentObjectSummary[] {
  assertNonEmpty(projectId, 'project_id');
  const rows = db
    .prepare(
      `SELECT object_id, project_id, sha256, byte_length, media_type, object_state, created_at
         FROM content_object
        WHERE project_id = ? AND object_state = 'visible'
        ORDER BY created_at, object_id`,
    )
    .all(projectId) as unknown as ContentObjectSummary[];
  return rows;
}

/**
 * 读取内容对象的原始字节。先核验 object_state（temporary/deleted 或不存在的行一律
 * 拒绝且不做区分，避免泄露对象存在性，§3.2/A20），再按宿主解析的磁盘路径读文件。
 * 文件缺失视为存储损坏，抛 Error。
 */
export function readContentObject(
  db: DatabaseSync,
  objectsRoot: string,
  projectId: string,
  objectId: string,
): Uint8Array {
  assertNonEmpty(projectId, 'project_id');
  assertNonEmpty(objectId, 'object_id');
  const row = db
    .prepare(`SELECT sha256, object_state FROM content_object WHERE project_id = ? AND object_id = ?`)
    .get(projectId, objectId) as { sha256: string; object_state: string } | undefined;
  if (!row || row.object_state !== 'visible') {
    throw new Error(`内容对象不存在或不可见（project_id=${projectId}）`);
  }
  const path = objectFilePathFor(objectsRoot, projectId, row.sha256);
  if (!existsSync(path)) {
    throw new Error(`内容对象文件缺失：object_id=${objectId}`);
  }
  return new Uint8Array(readFileSync(path));
}

/**
 * 清理遗留的临时文件（A21：工作进程落盘后、登记前崩溃，遗留可清理）。
 * 只删除 <objectsRoot>/<project>/objects/ 下以 .tmp 结尾、且 mtime 早于
 * olderThanMs 的文件；final 对象文件（64 位十六进制名，无扩展名）永不删除。
 * 返回删除的文件数。只读文件系统状态，不触碰数据库。
 */
export function cleanupTempObjects(objectsRoot: string, olderThanMs: number): number {
  if (typeof olderThanMs !== 'number' || !Number.isFinite(olderThanMs) || olderThanMs < 0) {
    throw new Error('olderThanMs 必须是非负数字（毫秒）');
  }
  if (!existsSync(objectsRoot)) {
    return 0;
  }
  const now = Date.now();
  let removed = 0;
  for (const projectEntry of readdirSync(objectsRoot, { withFileTypes: true })) {
    if (!projectEntry.isDirectory()) {
      continue;
    }
    const objectsDir = join(objectsRoot, projectEntry.name, 'objects');
    if (!existsSync(objectsDir)) {
      continue;
    }
    for (const entry of readdirSync(objectsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(TMP_SUFFIX)) {
        continue;
      }
      const filePath = join(objectsDir, entry.name);
      const stat = statSync(filePath);
      if (now - stat.mtimeMs > olderThanMs) {
        unlinkSync(filePath);
        removed += 1;
      }
    }
  }
  return removed;
}
