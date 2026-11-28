// 资料摄入服务的验收用例（v0.2 §11.1 + 对象字典 §1）：
//   A01 同一内容重复导入：新 Acquisition 总是创建；ContentObject 与 SourceVersion 复用；
//   A02 同 URI 正文改变：新 SourceVersion，旧版本行与旧块不动；
//   A03 同内容用新解析器重解析：新 ParseRevision + 新块，旧块与旧锚点不动
//       （含：在旧块上直接插一条 EvidenceAnchor 行，重解析后该行不变、join 仍解析到旧文本）；
//   PARSE_QUALITY_LOW（§8.3）；
//   A21 临时对象不可见、遗留可清理；幂等 schema 初始化。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { utimesSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

import { DatabaseSync } from 'node:sqlite';

import { initializeSchema, SCHEMA_VERSION } from '../src/schema.ts';
import { openDatabase } from '../src/storage.ts';
import {
  createCorpus,
  createProject,
  ensureProject,
  ingestSource,
  type IngestSourceInput,
} from '../src/sources.ts';
import {
  cleanupTempObjects,
  listVisibleContentObjects,
  markVisible,
  putContentObject,
  readContentObject,
} from '../src/content.ts';
import { PARSE_QUALITY_LOW, ResearchCoreError } from '../src/errors.ts';
import { sha256Hex } from '../src/hash.ts';
import { sliceByCodePoints } from '../src/spans.ts';

const NOW = '2026-01-01T00:00:00.000Z';

interface TestDb {
  db: DatabaseSync;
  dir: string;
  objectsRoot: string;
}

async function withDb(fn: (t: TestDb) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-sources-'));
  const objectsRoot = path.join(dir, 'objects-root');
  const db = openDatabase(path.join(dir, 'test.db'));
  try {
    await initializeSchema(db);
    await fn({ db, dir, objectsRoot });
  } finally {
    try {
      db.close();
    } catch {
      // 清理失败不掩盖用例本身的结果
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

/** 标准摄入输入：两个稳定块的解析结果包（宿主校验后的候选，§2）。 */
function ingestInput(overrides: Partial<IngestSourceInput> = {}): IngestSourceInput {
  return {
    project_id: '',
    canonical_uri: 'https://example.com/docs/v2.1',
    bytes: new TextEncoder().encode('# 标题\n\n正文内容。'),
    media_type: 'text/markdown',
    parser_build: 'parse-worker@1',
    normalizer_version: 'norm@1',
    config_hash: sha256Hex('cfg@1'),
    quality: 0.9,
    blocks: [
      { ordinal: 0, block_type: 'heading', text: '标题', locator: { kind: 'text_block', block_ordinal: 0 } },
      { ordinal: 1, block_type: 'paragraph', text: '正文内容。', locator: { kind: 'text_block', block_ordinal: 1 } },
    ],
    ...overrides,
  };
}

/** 在指定块上直接登记一条 EvidenceAnchor 行（模拟 Evidence Service 的宿主核验登记，§4.1）。 */
function insertAnchor(
  db: DatabaseSync,
  projectId: string,
  anchorId: string,
  sourceVersionId: string,
  parseRevisionId: string,
  blockId: string,
  blockText: string,
): string {
  const quote = sliceByCodePoints(blockText, 0, 3);
  db.prepare(
    `INSERT INTO evidence_anchor (project_id, anchor_id, source_version_id, parse_revision_id,
                                  block_id, span_start, span_end, quote, quote_sha256, locator, quality_flags)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    projectId,
    anchorId,
    sourceVersionId,
    parseRevisionId,
    blockId,
    0,
    3,
    quote,
    sha256Hex(quote),
    JSON.stringify({ kind: 'text_block', block_ordinal: 0 }),
    '[]',
  );
  return quote;
}

function count(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  const row = db.prepare(sql).get(...params) as { n: number | bigint };
  return Number(row.n);
}

test('createProject / ensureProject / createCorpus：宿主生成 ID 与归属校验', async () => {
  await withDb(async ({ db }) => {
    const project = createProject(db, {});
    assert.match(project.project_id, /^prj_/);
    assert.equal(project.policy_epoch, 'epoch-0');

    const custom = createProject(db, { policy_epoch: 'epoch-7' });
    assert.equal(custom.policy_epoch, 'epoch-7');

    // 行为 null-prototype 对象，逐字段比较而非整对象 deepEqual。
    const ensured = ensureProject(db, project.project_id);
    assert.equal(ensured.project_id, project.project_id);
    assert.equal(ensured.policy_epoch, 'epoch-0');
    assert.equal(ensured.created_at, project.created_at);
    assert.throws(() => ensureProject(db, 'prj_missing'), /不存在/);

    const corpus = await createCorpus(db, { project_id: project.project_id, name: '默认资料集' });
    assert.match(corpus.corpus_id, /^cor_/);
    assert.equal(corpus.revision, 1);
    await assert.rejects(
      createCorpus(db, { project_id: 'prj_missing', name: '孤立资料集' }),
      /不存在/,
    );
  });
});

test('ingestSource 基本路径：登记来源/回执/版本/解析修订/块，hash 服务计算', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const input = ingestInput({ project_id: project.project_id, response_metadata: { status: 200 } });
    const result = await ingestSource(db, objectsRoot, input);

    // 返回形状（§8.2 source.ingest 完成形态；ID 一律宿主生成）。
    assert.match(result.source_id, /^src_/);
    assert.match(result.acquisition_id, /^acq_/);
    assert.match(result.source_version_id, /^sv_/);
    assert.match(result.parse_revision_id, /^parse_/);
    assert.match(result.object_id, /^obj_/);
    assert.equal(result.quality, 0.9);
    assert.deepEqual(result.reused, {
      content_object: false,
      source: false,
      source_version: false,
      parse_revision: false,
    });
    assert.equal(result.block_ids.length, input.blocks.length);

    // 块行：ordinal、text_sha256 服务计算、locator/source_map JSON 往返。
    const rows = db
      .prepare(
        `SELECT block_id, ordinal, block_type, text, text_sha256, locator, source_map
           FROM document_block WHERE project_id = ? AND parse_revision_id = ? ORDER BY ordinal`,
      )
      .all(project.project_id, result.parse_revision_id) as unknown as {
      block_id: string;
      ordinal: number;
      block_type: string;
      text: string;
      text_sha256: string;
      locator: string;
      source_map: string | null;
    }[];
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.block_id), result.block_ids);
    assert.deepEqual(rows.map((r) => r.ordinal), [0, 1]);
    assert.equal(rows[1].text, '正文内容。');
    assert.equal(rows[1].text_sha256, sha256Hex('正文内容。')); // 服务计算，非调用方给定
    assert.deepEqual(JSON.parse(rows[1].locator), { kind: 'text_block', block_ordinal: 1 });

    // Acquisition：每次获取独立回执（D02），effective_uri 默认取规范 URI。
    const acq = db
      .prepare(
        `SELECT observed_at, effective_uri, response_metadata FROM acquisition
          WHERE project_id = ? AND acquisition_id = ?`,
      )
      .get(project.project_id, result.acquisition_id) as {
      observed_at: string;
      effective_uri: string;
      response_metadata: string;
    };
    assert.equal(acq.effective_uri, input.canonical_uri);
    assert.deepEqual(JSON.parse(acq.response_metadata), { status: 200 });

    // 内容对象可见且字节可读；来源行按字面登记规范 URI。
    assert.equal(listVisibleContentObjects(db, project.project_id).length, 1);
    const bytes = readContentObject(db, objectsRoot, project.project_id, result.object_id);
    assert.deepEqual(Array.from(bytes), Array.from(input.bytes));
    const source = db
      .prepare(`SELECT canonical_uri FROM source WHERE project_id = ? AND source_id = ?`)
      .get(project.project_id, result.source_id) as { canonical_uri: string };
    assert.equal(source.canonical_uri, input.canonical_uri);
  });
});

test('A01：相同内容重复导入 → 新 Acquisition 总是创建，ContentObject 与 SourceVersion 复用', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const input = ingestInput({ project_id: project.project_id });
    const first = await ingestSource(db, objectsRoot, input);
    const second = await ingestSource(db, objectsRoot, ingestInput({ project_id: project.project_id }));

    // 新回执、复用对象/版本/解析修订与块。
    assert.notEqual(second.acquisition_id, first.acquisition_id);
    assert.equal(second.source_id, first.source_id);
    assert.equal(second.source_version_id, first.source_version_id);
    assert.equal(second.parse_revision_id, first.parse_revision_id);
    assert.deepEqual(second.block_ids, first.block_ids);
    assert.deepEqual(second.reused, {
      content_object: true,
      source: true,
      source_version: true,
      parse_revision: true,
    });

    // 项目内内容与版本不重复（A01 预期行为）。
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM content_object WHERE project_id = ?`, project.project_id), 1);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM source_version WHERE project_id = ?`, project.project_id), 1);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM parse_revision WHERE project_id = ?`, project.project_id), 1);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM document_block WHERE project_id = ?`, project.project_id), 2);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM acquisition WHERE project_id = ?`, project.project_id), 2);
  });
});

test('A02：同 URI 正文改变 → 新 SourceVersion，旧版本行与旧块不动', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const first = await ingestSource(db, objectsRoot, ingestInput({ project_id: project.project_id }));

    const second = await ingestSource(
      db,
      objectsRoot,
      ingestInput({
        project_id: project.project_id,
        bytes: new TextEncoder().encode('# 标题\n\n正文内容已更新。'),
      }),
    );

    // Source 复用，版本与解析新建；版本标签按既有版本数递增。
    assert.equal(second.source_id, first.source_id);
    assert.notEqual(second.source_version_id, first.source_version_id);
    assert.notEqual(second.object_id, first.object_id);
    assert.deepEqual(second.reused, {
      content_object: false,
      source: true,
      source_version: false,
      parse_revision: false,
    });
    const newVersion = db
      .prepare(`SELECT version_label FROM source_version WHERE project_id = ? AND source_version_id = ?`)
      .get(project.project_id, second.source_version_id) as { version_label: string };
    assert.equal(newVersion.version_label, 'v2');

    // 旧版本行与旧块不动（旧报告不改绑，§7.1）。
    const oldVersion = db
      .prepare(`SELECT source_version_id, object_id, version_label FROM source_version WHERE source_version_id = ?`)
      .get(first.source_version_id) as { source_version_id: string; object_id: string; version_label: string };
    assert.equal(oldVersion.source_version_id, first.source_version_id);
    assert.equal(oldVersion.object_id, first.object_id);
    assert.equal(oldVersion.version_label, 'v1');
    const oldBlocks = db
      .prepare(`SELECT block_id, text FROM document_block WHERE project_id = ? AND parse_revision_id = ? ORDER BY ordinal`)
      .all(project.project_id, first.parse_revision_id) as unknown as { block_id: string; text: string }[];
    assert.deepEqual(oldBlocks.map((b) => b.block_id), first.block_ids);
    assert.equal(oldBlocks[1].text, '正文内容。');

    assert.equal(count(db, `SELECT COUNT(*) AS n FROM content_object WHERE project_id = ?`, project.project_id), 2);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM source_version WHERE project_id = ?`, project.project_id), 2);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM acquisition WHERE project_id = ?`, project.project_id), 2);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM document_block WHERE project_id = ?`, project.project_id), 4);
  });
});

test('A03：同内容新解析器重解析 → 新解析修订 + 新块，旧块与旧锚点不动且 join 仍解析到旧文本', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const first = await ingestSource(db, objectsRoot, ingestInput({ project_id: project.project_id }));
    const oldParagraphBlockId = first.block_ids[1];

    // 在旧块上直接登记一条锚点（宿主核验后生成，§4.1）。
    const quote = insertAnchor(
      db,
      project.project_id,
      'anc_keep',
      first.source_version_id,
      first.parse_revision_id,
      oldParagraphBlockId,
      '正文内容。',
    );

    // 相同内容、不同解析器 → 新解析修订与新块。
    const second = await ingestSource(
      db,
      objectsRoot,
      ingestInput({
        project_id: project.project_id,
        parser_build: 'parse-worker@2',
        config_hash: sha256Hex('cfg@2'),
      }),
    );
    assert.equal(second.source_version_id, first.source_version_id);
    assert.notEqual(second.parse_revision_id, first.parse_revision_id);
    assert.deepEqual(second.reused, {
      content_object: true,
      source: true,
      source_version: true,
      parse_revision: false,
    });
    assert.equal(second.block_ids.length, 2);
    assert.notEqual(second.block_ids[1], oldParagraphBlockId);

    // 旧块与旧解析修订不动。
    const oldBlock = db
      .prepare(`SELECT text, parse_revision_id FROM document_block WHERE block_id = ?`)
      .get(oldParagraphBlockId) as { text: string; parse_revision_id: string };
    assert.equal(oldBlock.text, '正文内容。');
    assert.equal(oldBlock.parse_revision_id, first.parse_revision_id);
    assert.equal(
      count(
        db,
        `SELECT COUNT(*) AS n FROM document_block WHERE project_id = ? AND parse_revision_id = ?`,
        project.project_id,
        first.parse_revision_id,
      ),
      2,
    );

    // 旧锚点行不变：引用与引文列未被触碰。
    const anchor = db
      .prepare(
        `SELECT anchor_id, source_version_id, parse_revision_id, block_id, span_start, span_end, quote, quote_sha256
           FROM evidence_anchor WHERE project_id = ? AND anchor_id = ?`,
      )
      .get(project.project_id, 'anc_keep') as {
      anchor_id: string;
      source_version_id: string;
      parse_revision_id: string;
      block_id: string;
      span_start: number;
      span_end: number;
      quote: string;
      quote_sha256: string;
    };
    assert.equal(anchor.block_id, oldParagraphBlockId);
    assert.equal(anchor.parse_revision_id, first.parse_revision_id);
    assert.equal(anchor.quote, quote);
    assert.equal(anchor.quote_sha256, sha256Hex(quote));

    // join 仍解析到旧文本（不是新解析的文本）。
    const joined = db
      .prepare(
        `SELECT b.text, b.parse_revision_id
           FROM evidence_anchor a
           JOIN document_block b ON b.project_id = a.project_id AND b.block_id = a.block_id
          WHERE a.project_id = ? AND a.anchor_id = ?`,
      )
      .get(project.project_id, 'anc_keep') as { text: string; parse_revision_id: string };
    assert.equal(joined.text, '正文内容。');
    assert.equal(joined.parse_revision_id, first.parse_revision_id);
  });
});

test('PARSE_QUALITY_LOW：质量低于门槛时整体拒绝，不产生半登记状态', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    await assert.rejects(
      ingestSource(db, objectsRoot, ingestInput({ project_id: project.project_id, quality: 0.4 })),
      (error: unknown) => {
        assert.ok(error instanceof ResearchCoreError);
        assert.equal(error.code, PARSE_QUALITY_LOW);
        assert.equal(error.retryable, false); // §8.3：换解析方式或标注缺口，不是原样重试
        assert.equal(error.details.quality, 0.4);
        assert.equal(error.details.min_quality, 0.5); // 默认门槛
        return true;
      },
    );
    // 拒绝发生在任何写入之前。
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM content_object WHERE project_id = ?`, project.project_id), 0);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM source WHERE project_id = ?`, project.project_id), 0);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM acquisition WHERE project_id = ?`, project.project_id), 0);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM document_block WHERE project_id = ?`, project.project_id), 0);

    // 自定义门槛：0.4 ≥ 0.3 → 通过，返回值包含 quality。
    const result = await ingestSource(
      db,
      objectsRoot,
      ingestInput({ project_id: project.project_id, quality: 0.4, min_quality: 0.3 }),
    );
    assert.equal(result.quality, 0.4);
  });
});

test('A21：temporary 行不可见、可 markVisible；readContentObject 校验 object_state', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const bytes = new TextEncoder().encode('可见内容');
    const put = await putContentObject(db, objectsRoot, project.project_id, bytes, 'text/plain');
    assert.equal(put.object_state, 'visible');
    assert.equal(put.reused, false);
    assert.equal(listVisibleContentObjects(db, project.project_id).length, 1);

    // 模拟“登记行后、markVisible 前”的状态：temporary 行不可见。
    const tmpSha = sha256Hex('临时字节');
    const tmpBytes = new TextEncoder().encode('临时字节');
    mkdirSync(path.join(objectsRoot, project.project_id, 'objects'), { recursive: true });
    writeFileSync(path.join(objectsRoot, project.project_id, 'objects', tmpSha), tmpBytes);
    db.prepare(
      `INSERT INTO content_object (project_id, object_id, sha256, byte_length, media_type, object_state, created_at)
       VALUES (?, ?, ?, ?, ?, 'temporary', ?)`,
    ).run(project.project_id, 'obj_tmp', tmpSha, tmpBytes.byteLength, 'text/plain', NOW);
    assert.equal(listVisibleContentObjects(db, project.project_id).length, 1); // temporary 不出现在可见列表
    assert.throws(() => readContentObject(db, objectsRoot, project.project_id, 'obj_tmp'));

    // markVisible 登记可见后，列表与读取都可用（幂等：重复 markVisible 成功）。
    await markVisible(db, project.project_id, 'obj_tmp');
    await markVisible(db, project.project_id, 'obj_tmp');
    const visible = listVisibleContentObjects(db, project.project_id);
    assert.equal(visible.length, 2);
    assert.deepEqual(
      visible.map((o) => o.object_id).sort(),
      [put.object_id, 'obj_tmp'].sort(),
    );
    assert.deepEqual(Array.from(readContentObject(db, objectsRoot, project.project_id, 'obj_tmp')), Array.from(tmpBytes));

    // 不存在的对象拒绝读取，且不泄露存在性差异（A20）。
    assert.throws(() => readContentObject(db, objectsRoot, project.project_id, 'obj_missing'), /不存在或不可见/);
    assert.throws(() => readContentObject(db, objectsRoot, 'prj_other', put.object_id), /不存在或不可见/);
  });
});

test('A21：cleanupTempObjects 只清理过期的 .tmp 遗留，不触碰正式对象文件', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const project = createProject(db, {});
    const objectsDir = path.join(objectsRoot, project.project_id, 'objects');
    mkdirSync(objectsDir, { recursive: true });

    // 过期遗留临时文件。
    const staleTmp = path.join(objectsDir, `${sha256Hex('stale')}.${randomUUID()}.tmp`);
    writeFileSync(staleTmp, 'stale');
    // 新鲜临时文件（尚未超时）。
    const freshTmp = path.join(objectsDir, `${sha256Hex('fresh')}.${randomUUID()}.tmp`);
    writeFileSync(freshTmp, 'fresh');
    // 已登记的正式对象文件（64 位十六进制名，无扩展名）——即使 mtime 很旧也不得删除。
    const put = await putContentObject(
      db,
      objectsRoot,
      project.project_id,
      new TextEncoder().encode('正式内容'),
      'text/plain',
    );
    const finalPath = path.join(objectsDir, put.sha256);
    assert.ok(existsSync(finalPath));
    const old = new Date(Date.now() - 60_000);
    utimesSync(staleTmp, old, old);
    utimesSync(finalPath, old, old);

    const removed = cleanupTempObjects(objectsRoot, 5_000);
    assert.equal(removed, 1);
    assert.equal(existsSync(staleTmp), false);
    assert.equal(existsSync(freshTmp), true);
    assert.equal(existsSync(finalPath), true);
  });
});

test('重复 initializeSchema 幂等，不报错且 schema_version 不被覆盖', async () => {
  await withDb(async ({ db }) => {
    await initializeSchema(db);
    await initializeSchema(db);
    const row = db.prepare(`SELECT value FROM schema_meta WHERE key = 'schema_version'`).get() as {
      value: string;
    };
    assert.equal(row.value, SCHEMA_VERSION);
    // 幂等初始化后业务写入仍正常。
    const project = createProject(db, {});
    assert.match(project.project_id, /^prj_/);
  });
});

test('跨项目导入同一资料：建立新的项目对象身份，不做跨项目物理共享（§3.2）', async () => {
  await withDb(async ({ db, objectsRoot }) => {
    const p1 = createProject(db, {});
    const p2 = createProject(db, {});
    const r1 = await ingestSource(db, objectsRoot, ingestInput({ project_id: p1.project_id }));
    const r2 = await ingestSource(db, objectsRoot, ingestInput({ project_id: p2.project_id }));

    // 同一原始字节，各项目各自的对象身份。
    assert.notEqual(r1.object_id, r2.object_id);
    const dir1 = path.join(objectsRoot, p1.project_id, 'objects');
    const dir2 = path.join(objectsRoot, p2.project_id, 'objects');
    assert.notEqual(dir1, dir2);
    assert.equal(listVisibleContentObjects(db, p1.project_id).length, 1);
    assert.equal(listVisibleContentObjects(db, p2.project_id).length, 1);
    // p2 不能用 p1 的 object_id 读取（A20：不返回片段、正文或可猜测路径）。
    assert.throws(() => readContentObject(db, objectsRoot, p2.project_id, r1.object_id), /不存在或不可见/);
  });
});
