// 端到端最小切片：公开模拟样例 → 摄入 → 锚点/结论/依赖 → 快照 → 报告 → 产物复核。
// 以及解析器、转义与复核对篡改的检出。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { ANCHOR_MISMATCH, ResearchCoreError } from '../src/errors.ts';
import { extractMarkdownSection, parseMarkdown } from '../src/parse/markdown.ts';
import { escapeMarkdown } from '../src/render/markdown.ts';
import { checkReportArtifact, citedNumbers } from '../src/research/check.ts';
import { loadPlan, runPlan, type ResearchPlan } from '../src/research/run-plan.ts';
import { initializeSchema } from '../src/schema.ts';
import { openDatabase } from '../src/storage.ts';
import type { CitationManifest, ReportRevision, ReportTree } from '../src/types.ts';

const PLAN_PATH = resolve(import.meta.dirname, '../fixtures/starter-comparison.plan.json');

async function withDb<T>(fn: (db: DatabaseSync, dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'rc-loop-'));
  const db = openDatabase(join(dir, 'research.db'));
  try {
    await initializeSchema(db);
    return await fn(db, dir);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 解析器
// ---------------------------------------------------------------------------

test('parseMarkdown：标题、段落、列表、引用块、代码块分块，CRLF 规范化为 LF', () => {
  const text = '# 标题\r\n\r\n第一段\r\n续行\r\n\r\n- 项一\r\n2. 项二\r\n\r\n> 引用\r\n\r\n```\r\ncode # 不是标题\r\n```\r\n';
  const { normalized, blocks } = parseMarkdown(text);
  assert.ok(!normalized.includes('\r'));
  assert.deepEqual(
    blocks.map((b) => [b.block_type, b.text]),
    [
      ['heading_1', '标题'],
      ['paragraph', '第一段\n续行'],
      ['list_item', '项一'],
      ['list_item', '项二'],
      ['blockquote', '引用'],
      ['code', 'code # 不是标题'],
    ],
  );
  blocks.forEach((b, i) => {
    assert.equal(b.ordinal, i);
    assert.deepEqual(b.locator, { kind: 'text_block', block_ordinal: i, display_line_start: (b.source_map as { line_start: number }).line_start });
  });
});

test('extractMarkdownSection：截取到下一个同级标题；不存在或重复时报错', () => {
  const doc = '# 总\n\n## 甲\n\n### 甲1\n\n内容甲\n\n## 乙\n\n内容乙\n';
  assert.equal(extractMarkdownSection(doc, '甲'), '## 甲\n\n### 甲1\n\n内容甲\n');
  assert.throws(() => extractMarkdownSection(doc, '丙'), /恰好出现一次/);
  assert.throws(() => extractMarkdownSection('## 甲\n\n## 甲\n', '甲'), /恰好出现一次/);
});

// ---------------------------------------------------------------------------
// 端到端
// ---------------------------------------------------------------------------

test('starter 样例端到端：生成带引用报告，复核无发现，记录落库', async () => {
  await withDb(async (db, dir) => {
    const { plan, baseDir } = loadPlan(PLAN_PATH);
    const result = await runPlan(db, join(dir, 'objects'), plan, baseDir);

    assert.deepEqual(result.findings, []);
    assert.equal(result.snapshot.state, 'sealed');
    assert.equal(result.counts.sources, 2);
    assert.equal(result.counts.claims, plan.claims.length);
    assert.equal(result.counts.citations, plan.claims.length);

    // 每条逐字引文都出现在报告里；每个引用编号都在正文出现。
    for (const claim of plan.claims) {
      for (const ev of claim.evidence ?? []) {
        assert.ok(result.markdown.includes(escapeMarkdown(ev.quote)), `报告缺少引文：${ev.quote}`);
      }
    }
    const cited = citedNumbers(result.markdown);
    for (let n = 1; n <= result.counts.citations; n += 1) {
      assert.ok(cited.has(n), `正文缺少 [${n}]`);
    }
    // 缺口与草稿状态如实呈现。
    assert.match(result.markdown, /资料缺口/);
    assert.match(result.markdown, /语义复核尚未执行/);
    // 没有复核记录时，结论不得显示为“有支持”。
    assert.doesNotMatch(result.markdown, /有支持/);

    const task = db.prepare('SELECT status FROM task WHERE project_id = ? AND task_id = ?').get(result.project_id, result.task_id) as {
      status: string;
    };
    assert.equal(task.status, 'Done');
    const rr = db
      .prepare('SELECT delivery_status, artifact_hash FROM report_revision WHERE project_id = ? AND report_revision_id = ?')
      .get(result.project_id, result.report_revision_id) as { delivery_status: string; artifact_hash: string };
    assert.equal(rr.delivery_status, 'draft');
    assert.equal(rr.artifact_hash.length, 64);
    const entries = db
      .prepare('SELECT COUNT(*) AS n FROM citation_manifest_entry WHERE project_id = ? AND report_revision_id = ?')
      .get(result.project_id, result.report_revision_id) as { n: number };
    assert.equal(Number(entries.n), result.counts.citations);
    const statuses = db
      .prepare('SELECT DISTINCT epistemic_status AS s FROM claim_revision WHERE project_id = ?')
      .all(result.project_id) as { s: string }[];
    assert.deepEqual(statuses.map((r) => r.s), ['insufficient']);
  });
});

test('同一计划运行两次：报告正文除 ID 外一致（确定性渲染）', async () => {
  const strip = (md: string): string => md.replace(/`rr_[^`]+`/g, '').replace(/`[0-9a-f]{12}`/g, '');
  const run = async (): Promise<string> =>
    withDb(async (db, dir) => {
      const { plan, baseDir } = loadPlan(PLAN_PATH);
      return (await runPlan(db, join(dir, 'objects'), plan, baseDir)).markdown;
    });
  assert.equal(strip(await run()), strip(await run()));
});

// ---------------------------------------------------------------------------
// 负例：引文必须逐字、唯一
// ---------------------------------------------------------------------------

function tinyPlan(quote: string): ResearchPlan {
  return {
    title: 't',
    authored_by: 'test',
    questions: [{ id: 'q', text: 'q' }],
    sources: [{ key: 'S', title: 's', path: 'doc.md' }],
    claims: [{ key: 'c', question: 'q', kind: 'reported_fact', statement: 's', evidence: [{ source: 'S', quote }] }],
    outline: [{ claim: 'c' }],
  };
}

test('引文不在原文中或出现多次：ANCHOR_MISMATCH，不猜测位置', async () => {
  const { writeFileSync } = await import('node:fs');
  for (const [quote, reason] of [
    ['原文里没有的话', 'quote_not_found'],
    ['重复', 'quote_ambiguous'],
  ] as const) {
    await withDb(async (db, dir) => {
      writeFileSync(join(dir, 'doc.md'), '# 文\n\n重复一次。\n\n重复两次。\n');
      await assert.rejects(runPlan(db, join(dir, 'objects'), tinyPlan(quote), dir), (error: unknown) => {
        assert.ok(error instanceof ResearchCoreError);
        assert.equal(error.code, ANCHOR_MISMATCH);
        assert.equal((error.details as { reason: string }).reason, reason);
        return true;
      });
    });
  }
});

// ---------------------------------------------------------------------------
// 复核对篡改的检出
// ---------------------------------------------------------------------------

async function runStarter(db: DatabaseSync, dir: string) {
  const { plan, baseDir } = loadPlan(PLAN_PATH);
  const result = await runPlan(db, join(dir, 'objects'), plan, baseDir);
  const rr = db
    .prepare('SELECT * FROM report_revision WHERE project_id = ? AND report_revision_id = ?')
    .get(result.project_id, result.report_revision_id) as Record<string, string>;
  const revision: ReportRevision = {
    report_revision_id: rr.report_revision_id as string,
    project_id: rr.project_id as string,
    snapshot_id: rr.snapshot_id as string,
    tree_hash: rr.tree_hash as string,
    citation_manifest_hash: rr.citation_manifest_hash as string,
    artifact_hash: rr.artifact_hash as string,
    validation_policy_id: rr.validation_policy_id as string,
    delivery_status: 'draft',
    review_level: 'model_assisted',
  };
  return { result, revision };
}

test('复核：删掉正文引用、插入未知编号、改动产物字节均被检出', async () => {
  await withDb(async (db, dir) => {
    const { result, revision } = await runStarter(db, dir);
    // 本切片尚未持久化 ReportTree 正文（N02 report_payload），这里从数据库读回清单，
    // 树用占位对象：预期它稳定产生 TREE_HASH_MISMATCH，其余发现只来自被篡改的正文。
    const base = { project_id: result.project_id, revision, snapshot: result.snapshot };
    const manifestEntries = db
      .prepare('SELECT * FROM citation_manifest_entry WHERE project_id = ? AND report_revision_id = ? ORDER BY number')
      .all(result.project_id, result.report_revision_id) as Record<string, string>[];
    const manifest: CitationManifest = {
      schema_version: '1.0',
      report_revision_id: result.report_revision_id,
      entries: manifestEntries.map((e) => ({
        number: Number(e.number),
        claim_revision_id: e.claim_revision_id as string,
        evidence_link_revision_ids: JSON.parse(e.evidence_link_revision_ids as string),
        anchor_ids: JSON.parse(e.anchor_ids as string),
        source_version_ids: JSON.parse(e.source_version_ids as string),
      })),
    };
    const tree = { schema_version: '1.0', snapshot_id: result.snapshot.snapshot_id, nodes: [] } as ReportTree;
    const codes = (markdown: string): string[] =>
      checkReportArtifact(db, { ...base, tree, manifest, markdown }).map((f) => f.code);

    // 基线：从数据库读回的清单与登记 hash 一致；占位树导致 TREE_HASH_MISMATCH，其余无发现。
    assert.deepEqual(codes(result.markdown), ['TREE_HASH_MISMATCH']);

    const dropped = result.markdown.replace(/\[3\]/g, '');
    assert.deepEqual(new Set(codes(dropped)), new Set(['TREE_HASH_MISMATCH', 'ARTIFACT_HASH_MISMATCH', 'CITATION_NOT_RENDERED']));

    const extra = `${result.markdown}\n另见 [99]\n`;
    assert.ok(codes(extra).includes('CITATION_UNKNOWN'));

    // 被转义的方括号不算引用。
    assert.equal(citedNumbers(escapeMarkdown('文中写着 [3]')).size, 0);
  });
});

test('复核：存储中的原文块被绕过触发器改动后，锚点核对失败', async () => {
  await withDb(async (db, dir) => {
    const { result, revision } = await runStarter(db, dir);
    db.exec('DROP TRIGGER trg_document_block_immutable');
    db.prepare("UPDATE document_block SET text = replace(text, 'OCR', 'ocr') WHERE project_id = ?").run(result.project_id);
    const tree = { schema_version: '1.0', snapshot_id: result.snapshot.snapshot_id, nodes: [] } as ReportTree;
    // 从数据库读回清单中的锚点集合。
    const entries = db
      .prepare('SELECT number, claim_revision_id, anchor_ids FROM citation_manifest_entry WHERE project_id = ? AND report_revision_id = ?')
      .all(result.project_id, result.report_revision_id) as Record<string, string>[];
    const manifest: CitationManifest = {
      schema_version: '1.0',
      report_revision_id: result.report_revision_id,
      entries: entries.map((e) => ({
        number: Number(e.number),
        claim_revision_id: e.claim_revision_id as string,
        evidence_link_revision_ids: [],
        anchor_ids: JSON.parse(e.anchor_ids as string),
        source_version_ids: [],
      })),
    };
    const findings = checkReportArtifact(db, {
      project_id: result.project_id,
      revision,
      tree,
      manifest,
      snapshot: result.snapshot,
      markdown: result.markdown,
    });
    assert.ok(findings.some((f) => f.code === 'ANCHOR_MISMATCH'));
  });
});

test('escapeMarkdown：不输出原始 HTML', () => {
  assert.equal(escapeMarkdown('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeMarkdown('a|b *c*'), 'a\\|b \\*c\\*');
});
