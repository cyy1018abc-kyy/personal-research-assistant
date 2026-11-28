// 存储基础设施与 schema 的契约测试（v0.2 §7.4、§10）：
//   - foreign_keys 连接级回读核验（T1）；
//   - 外键违规与跨项目组合外键被拒（§10：防止“单个 ID 存在但归属错误”）；
//   - 事务回滚与 SQLITE_BUSY 的有界退避（§7.4 短事务，STORAGE_BUSY retryable=true）；
//   - 不可变列触发器（§3.1/§4.2：已被引用后不原地改文本或定位；修改即创建新修订）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DatabaseSync } from 'node:sqlite';

import { assertForeignKeysOn, openDatabase, withTransaction } from '../src/storage.ts';
import { initializeSchema } from '../src/schema.ts';
import { ResearchCoreError, STORAGE_BUSY } from '../src/errors.ts';
import { sha256Hex } from '../src/hash.ts';
import { sliceByCodePoints } from '../src/spans.ts';

const NOW = '2026-01-01T00:00:00.000Z';

interface TestDb {
  db: DatabaseSync;
  dir: string;
}

/** 每个用例独立的临时目录 + 已初始化 schema 的连接；结束自动清理（Windows 重试删除）。 */
async function withDb(fn: (t: TestDb) => Promise<void> | void, options = {}): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-storage-'));
  const db = openDatabase(path.join(dir, 'test.db'), options);
  try {
    await initializeSchema(db);
    await fn({ db, dir });
  } finally {
    try {
      db.close();
    } catch {
      // 清理失败不掩盖用例本身的结果
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

/** 种子：一条完整的来源链 project → content_object → source → source_version → parse_revision → block。 */
function seedSourceChain(db: DatabaseSync, projectId: string): void {
  db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
    projectId,
    'epoch-0',
    NOW,
  );
  db.prepare(
    `INSERT INTO content_object (project_id, object_id, sha256, byte_length, media_type, object_state, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'obj_1', sha256Hex('原始字节'), 12, 'text/plain', 'visible', NOW);
  db.prepare(
    `INSERT INTO source (project_id, source_id, origin_type, canonical_uri, publisher, upstream_source_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'src_1', 'import', 'https://example.com/a', null, null);
  db.prepare(
    `INSERT INTO source_version (project_id, source_version_id, source_id, object_id, version_label, first_observed_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'sv_1', 'src_1', 'obj_1', 'v1', NOW);
  db.prepare(
    `INSERT INTO parse_revision (project_id, parse_revision_id, source_version_id,
                                 parser_build, normalizer_version, config_hash, quality)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'parse_1', 'sv_1', 'parse-worker@1', 'norm@1', sha256Hex('cfg1'), 0.9);
  db.prepare(
    `INSERT INTO document_block (project_id, block_id, parse_revision_id, ordinal,
                                 block_type, text, text_sha256, locator, source_map)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    projectId,
    'block_1',
    'parse_1',
    0,
    'paragraph',
    '第一段文本',
    sha256Hex('第一段文本'),
    JSON.stringify({ kind: 'text_block', block_ordinal: 0 }),
    null,
  );
}

/** 种子：task → claim → claim_revision。 */
function seedClaimChain(db: DatabaseSync, projectId: string): void {
  db.prepare(
    `INSERT INTO task (project_id, task_id, status, spec_revision, control_revision, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'task_1', 'Planned', 0, 0, NOW);
  db.prepare(`INSERT INTO claim (project_id, claim_id, created_at) VALUES (?, ?, ?)`).run(
    projectId,
    'claim_1',
    NOW,
  );
  db.prepare(
    `INSERT INTO claim_revision (project_id, claim_revision_id, claim_id, task_id, question_id,
                                 statement, kind, scope, epistemic_status, freshness_status,
                                 authored_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    projectId,
    'cr_1',
    'claim_1',
    'task_1',
    'q_1',
    '原始措辞',
    'reported_fact',
    '{}',
    'insufficient',
    'current_in_scope',
    'model@1',
    NOW,
  );
}

/** 种子：指向 block_1 [0,3) 的锚点（quote 为码点切片，hash 由服务侧重算）。 */
function seedAnchor(db: DatabaseSync, projectId: string): void {
  const quote = sliceByCodePoints('第一段文本', 0, 3);
  db.prepare(
    `INSERT INTO evidence_anchor (project_id, anchor_id, source_version_id, parse_revision_id,
                                  block_id, span_start, span_end, quote, quote_sha256, locator, quality_flags)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(projectId, 'anc_1', 'sv_1', 'parse_1', 'block_1', 0, 3, quote, sha256Hex(quote), '{}', '[]');
}

function count(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  const row = db.prepare(sql).get(...params) as { n: number | bigint };
  return Number(row.n);
}

test('openDatabase：WAL、busy_timeout 与 foreign_keys 均回读核验（T1）', async () => {
  await withDb(async ({ db }) => {
    assert.equal(assertForeignKeysOn(db), true);
    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(fk.foreign_keys, 1);
    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(journal.journal_mode, 'wal');
    const busy = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    assert.equal(busy.timeout, 2000); // 默认 2000ms
  });
});

test('foreign_keys 被关闭时 assertForeignKeysOn 抛错（连接级开关必须回读）', async () => {
  await withDb(async ({ db }) => {
    db.exec('PRAGMA foreign_keys = OFF');
    assert.throws(() => assertForeignKeysOn(db), /foreign_keys/);
  });
});

test('外键违规被拒：为不存在的 parse_revision 插入块', async () => {
  await withDb(async ({ db }) => {
    db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
      'prj_1',
      'epoch-0',
      NOW,
    );
    assert.throws(() => {
      db.prepare(
        `INSERT INTO document_block (project_id, block_id, parse_revision_id, ordinal,
                                     block_type, text, text_sha256, locator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('prj_1', 'block_x', 'parse_missing', 0, 'paragraph', '文本', sha256Hex('文本'), '{}');
    }, /FOREIGN KEY/);
  });
});

test('跨项目组合外键被拒：p2 引用 (p1, parse_revision_id) 抛错', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
      'prj_2',
      'epoch-0',
      NOW,
    );
    // 跨项目引用：parse_revision 只存在于 (prj_1, parse_1)，(prj_2, parse_1) 不存在。
    assert.throws(() => {
      db.prepare(
        `INSERT INTO document_block (project_id, block_id, parse_revision_id, ordinal,
                                     block_type, text, text_sha256, locator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('prj_2', 'block_x', 'parse_1', 0, 'paragraph', '文本', sha256Hex('文本'), '{}');
    }, /FOREIGN KEY/);
    // 正向对照：同项目内引用合法。
    db.prepare(
      `INSERT INTO document_block (project_id, block_id, parse_revision_id, ordinal,
                                   block_type, text, text_sha256, locator)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prj_1', 'block_ok', 'parse_1', 1, 'paragraph', '文本', sha256Hex('文本'), '{}');
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM document_block WHERE project_id = 'prj_1'`), 2);
  });
});

test('EvidenceAnchor 的同链组合外键：版本/解析/块必须属于同一条链（§10）', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    // 同一 source_version 的第二个解析修订与块。
    db.prepare(
      `INSERT INTO parse_revision (project_id, parse_revision_id, source_version_id,
                                   parser_build, normalizer_version, config_hash, quality)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('prj_1', 'parse_2', 'sv_1', 'parse-worker@2', 'norm@1', sha256Hex('cfg2'), 0.9);
    db.prepare(
      `INSERT INTO document_block (project_id, block_id, parse_revision_id, ordinal,
                                   block_type, text, text_sha256, locator)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prj_1', 'block_2', 'parse_2', 0, 'paragraph', '另一解析的文本', sha256Hex('另一解析的文本'), '{}');

    // 块属于 parse_2，锚点却声称 parse_1 → 组合外键拒绝。
    assert.throws(() => {
      db.prepare(
        `INSERT INTO evidence_anchor (project_id, anchor_id, source_version_id, parse_revision_id,
                                      block_id, span_start, span_end, quote, quote_sha256, locator, quality_flags)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('prj_1', 'anc_bad_block', 'sv_1', 'parse_1', 'block_2', 0, 1, 'x', sha256Hex('x'), '{}', '[]');
    }, /FOREIGN KEY/);

    // 同一项目内版本错配：parse_2 属于 sv_1，但另一个 source_version 引用其块也必须拒绝。
    db.prepare(
      `INSERT INTO source (project_id, source_id, origin_type, canonical_uri, publisher, upstream_source_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('prj_1', 'src_2', 'import', 'https://example.com/b', null, null);
    db.prepare(
      `INSERT INTO source_version (project_id, source_version_id, source_id, object_id, version_label, first_observed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('prj_1', 'sv_2', 'src_2', 'obj_1', 'v1', NOW);
    assert.throws(() => {
      db.prepare(
        `INSERT INTO evidence_anchor (project_id, anchor_id, source_version_id, parse_revision_id,
                                      block_id, span_start, span_end, quote, quote_sha256, locator, quality_flags)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('prj_1', 'anc_bad_sv', 'sv_2', 'parse_2', 'block_2', 0, 1, 'x', sha256Hex('x'), '{}', '[]');
    }, /FOREIGN KEY/);

    // 正向对照：版本、解析、块同链 → 接受。
    seedAnchor(db, 'prj_1');
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM evidence_anchor WHERE project_id = 'prj_1'`), 1);
  });
});

test('事务回滚：fn 抛错后无部分写入；成功事务正常提交', async () => {
  await withDb(async ({ db }) => {
    await assert.rejects(
      withTransaction(db, () => {
        db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
          'prj_rb',
          'epoch-0',
          NOW,
        );
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM project WHERE project_id = 'prj_rb'`), 0);

    await withTransaction(db, () => {
      db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
        'prj_ok',
        'epoch-0',
        NOW,
      );
    });
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM project WHERE project_id = 'prj_ok'`), 1);
  });
});

test('withTransaction 拒绝嵌套调用（短事务边界）', async () => {
  await withDb(async ({ db }) => {
    await assert.rejects(
      withTransaction(db, async () => {
        await withTransaction(db, () => undefined);
      }),
      /嵌套/,
    );
  });
});

test('SQLITE_BUSY：有界退避重试后抛 STORAGE_BUSY（retryable=true）；锁释放后恢复', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-storage-busy-'));
  const db = openDatabase(path.join(dir, 'test.db'), { busyTimeoutMs: 10 });
  try {
    await initializeSchema(db);
    // 第二个连接持写锁（EXCLUSIVE 在 WAL 下等价于 IMMEDIATE，阻塞其他写者）。
    const db2 = openDatabase(path.join(dir, 'test.db'), { busyTimeoutMs: 10 });
    try {
      db2.exec('BEGIN EXCLUSIVE');
      let fnCalls = 0;
      await assert.rejects(
        withTransaction(
          db,
          () => {
            fnCalls += 1;
            return true;
          },
          { maxAttempts: 3, initialBackoffMs: 5 },
        ),
        (error: unknown) => {
          assert.ok(error instanceof ResearchCoreError);
          assert.equal(error.code, STORAGE_BUSY);
          assert.equal(error.retryable, true); // §8.3：STORAGE_BUSY 允许同幂等身份有界退避重试
          assert.equal(error.details.attempts, 3);
          return true;
        },
      );
      // BEGIN 一直失败，业务函数从未执行（不会出现半事务）。
      assert.equal(fnCalls, 0);
      db2.exec('ROLLBACK');
    } finally {
      try {
        db2.close();
      } catch {
        // 忽略
      }
    }
    // 锁释放后同连接可正常写入，未留下悬挂锁。
    await withTransaction(db, () => {
      db.prepare(`INSERT INTO project (project_id, policy_epoch, created_at) VALUES (?, ?, ?)`).run(
        'prj_after_busy',
        'epoch-0',
        NOW,
      );
    });
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM project`), 1);
  } finally {
    try {
      db.close();
    } catch {
      // 忽略
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('不可变触发器：DocumentBlock 的 text/text_sha256/locator/block_type 拒绝原地修改', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    for (const [column, value] of [
      ['text', '被篡改的文本'],
      ['text_sha256', sha256Hex('被篡改的文本')],
      ['locator', JSON.stringify({ kind: 'text_block', block_ordinal: 9 })],
      ['block_type', 'heading'],
    ] as const) {
      assert.throws(() => {
        db.prepare(`UPDATE document_block SET ${column} = ? WHERE project_id = ? AND block_id = ?`).run(
          value,
          'prj_1',
          'block_1',
        );
      }, /不可原地修改/, `列 ${column} 应被触发器拒绝`);
    }
    // 原值未被破坏。
    const row = db
      .prepare(`SELECT text FROM document_block WHERE project_id = ? AND block_id = ?`)
      .get('prj_1', 'block_1') as { text: string };
    assert.equal(row.text, '第一段文本');
    // 非保护列（服务侧映射补充）仍可更新。
    db.prepare(`UPDATE document_block SET source_map = ? WHERE project_id = ? AND block_id = ?`).run(
      '{"page":0}',
      'prj_1',
      'block_1',
    );
  });
});

test('不可变触发器：ClaimRevision 的 statement/kind/scope 拒绝原地修改', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    seedClaimChain(db, 'prj_1');
    for (const [column, value] of [
      ['statement', '被改写的措辞'],
      ['kind', 'empirical_result'],
      ['scope', '{"object":"被改写"}'],
    ] as const) {
      assert.throws(() => {
        db.prepare(`UPDATE claim_revision SET ${column} = ? WHERE project_id = ? AND claim_revision_id = ?`).run(
          value,
          'prj_1',
          'cr_1',
        );
      }, /不可原地修改/, `列 ${column} 应被触发器拒绝`);
    }
    // 语义状态由服务按规则计算，允许更新（§4.2）；superseded_by 允许回填。
    db.prepare(`UPDATE claim_revision SET epistemic_status = ? WHERE project_id = ? AND claim_revision_id = ?`).run(
      'supported',
      'prj_1',
      'cr_1',
    );
    db.prepare(`UPDATE claim_revision SET superseded_by = ? WHERE project_id = ? AND claim_revision_id = ?`).run(
      'cr_2',
      'prj_1',
      'cr_1',
    );
  });
});

test('不可变触发器：ParseRevision 的 parser_build/normalizer_version/config_hash 拒绝原地修改', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    for (const [column, value] of [
      ['parser_build', 'parse-worker@2'],
      ['normalizer_version', 'norm@2'],
      ['config_hash', sha256Hex('cfg2')],
    ] as const) {
      assert.throws(() => {
        db.prepare(`UPDATE parse_revision SET ${column} = ? WHERE project_id = ? AND parse_revision_id = ?`).run(
          value,
          'prj_1',
          'parse_1',
        );
      }, /不可原地修改/, `列 ${column} 应被触发器拒绝`);
    }
    // quality 允许服务侧更新（未列入不可变口径）。
    db.prepare(`UPDATE parse_revision SET quality = ? WHERE project_id = ? AND parse_revision_id = ?`).run(
      0.95,
      'prj_1',
      'parse_1',
    );
  });
});

test('不可变触发器：EvidenceAnchor 的全部引用与引文列拒绝原地修改', async () => {
  await withDb(async ({ db }) => {
    seedSourceChain(db, 'prj_1');
    seedAnchor(db, 'prj_1');
    for (const [column, value] of [
      ['source_version_id', 'sv_2'],
      ['parse_revision_id', 'parse_2'],
      ['block_id', 'block_2'],
      ['span_start', 1],
      ['span_end', 2],
      ['quote', '被改引文'],
      ['quote_sha256', sha256Hex('被改引文')],
      ['locator', '{"kind":"text_block","block_ordinal":9}'],
      ['quality_flags', '["ocr_text"]'],
    ] as const) {
      assert.throws(() => {
        db.prepare(`UPDATE evidence_anchor SET ${column} = ? WHERE project_id = ? AND anchor_id = ?`).run(
          value,
          'prj_1',
          'anc_1',
        );
      }, /不可原地修改/, `列 ${column} 应被触发器拒绝`);
    }
    // 原值未被破坏。
    const row = db
      .prepare(`SELECT quote, block_id FROM evidence_anchor WHERE project_id = ? AND anchor_id = ?`)
      .get('prj_1', 'anc_1') as { quote: string; block_id: string };
    assert.equal(row.quote, sliceByCodePoints('第一段文本', 0, 3));
    assert.equal(row.block_id, 'block_1');
  });
});
