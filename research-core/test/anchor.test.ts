// verifyAnchor 的契约测试：以 §9.1 完整锚点示例为固定样本，覆盖附录 A 末段列出的
// 跨字段检查（span 范围、quote 等于块切片、hash 重算一致）与验收用例 A06。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ANCHOR_MISMATCH, ResearchCoreError } from '../src/errors.ts';
import { verifyAnchor } from '../src/anchor.ts';
import type { EvidenceAnchor } from '../src/types.ts';

// §9.1 原文锚点示例：引文恰有 14 个码点，span=[0,14)，page_index=6 为 PDF 第七页。
const QUOTE = '版本2.1支持本地嵌入模型。';
const DOC_SHA = '50ecc3a9015b166e139c0b0f28ecc1ffc5524b97f5aca2d067cebfa43afcca7b';

const DOC_ANCHOR: EvidenceAnchor = {
  schema_version: '1.0',
  anchor_id: 'anc_demo_01',
  project_id: 'prj_demo',
  source_version_id: 'sv_demo_01',
  parse_revision_id: 'parse_demo_01',
  block_id: 'block_demo_07',
  span: { start: 0, end: 14 },
  quote: QUOTE,
  quote_sha256: DOC_SHA,
  locator: {
    kind: 'pdf_page',
    page_index: 6,
    display_page_label: null,
  },
  quality_flags: [],
};

function catchAnchorError(fn: () => unknown, expectedReason: string): ResearchCoreError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ResearchCoreError, '应抛出 ResearchCoreError');
  assert.equal(caught.code, ANCHOR_MISMATCH);
  assert.equal(caught.details.reason, expectedReason);
  return caught;
}

test('§9.1 完整锚点通过 verifyAnchor', () => {
  assert.equal(verifyAnchor(DOC_ANCHOR, QUOTE), true);
});

test('A06：锚点 quote 与原文差一个字符 → quote_mismatch，并携带可公开的对象 ID', () => {
  const anchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    quote: '版本2.1支持本地嵌入模塑。', // “型”→“塑”
  };
  const error = catchAnchorError(() => verifyAnchor(anchor, QUOTE), 'quote_mismatch');
  assert.equal(error.details.anchor_id, 'anc_demo_01');
  assert.equal(error.details.block_id, 'block_demo_07');
});

test('锚点 hash 改一位 → hash_mismatch', () => {
  const anchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    quote_sha256: `${DOC_SHA.slice(0, -1)}c`,
  };
  const error = catchAnchorError(() => verifyAnchor(anchor, QUOTE), 'hash_mismatch');
  assert.equal(error.details.recomputed_sha256, DOC_SHA);
  assert.equal(error.details.anchor_id, 'anc_demo_01');
});

test('锚点 span end 超长 → span_out_of_range', () => {
  const anchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    span: { start: 0, end: 15 },
  };
  catchAnchorError(() => verifyAnchor(anchor, QUOTE), 'span_out_of_range');
});

test('锚点 span start === end → span_start_not_before_end', () => {
  const anchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    span: { start: 5, end: 5 },
  };
  catchAnchorError(() => verifyAnchor(anchor, QUOTE), 'span_start_not_before_end');
});

test('块内偏移锚点：span 不从 0 开始时同样通过', () => {
  const blockText = '前言。版本2.1支持本地嵌入模型。后续';
  const anchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    span: { start: 3, end: 17 },
  };
  assert.equal(verifyAnchor(anchor, blockText), true);
});

test('三种 locator 类型都能通过文本校验（locator 结构由权威 schema 管理）', () => {
  const textAnchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    anchor_id: 'anc_demo_02',
    locator: {
      kind: 'text_block',
      block_ordinal: 7,
    },
  };
  assert.equal(verifyAnchor(textAnchor, QUOTE), true);

  const webAnchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    anchor_id: 'anc_demo_03',
    locator: {
      kind: 'web_snapshot',
      snapshot_object_id: 'obj_snapshot_01',
      block_ordinal: 2,
      heading_path: ['本地处理能力'],
    },
  };
  assert.equal(verifyAnchor(webAnchor, QUOTE), true);
});

test('范围边界：项目归属/版本链不一致不属于本函数的检查（§10，由服务层与封存检查执行）', () => {
  // ID 链不一致的锚点仍能通过文本校验：本函数只对传入的块文本做确定性检查，
  // project_id/source_version_id/parse_revision_id/block_id 的归属与同链一致由
  // Evidence Service 与 snapshot.seal 核对，不能把未实现的检查写成已保证。
  const offChainAnchor: EvidenceAnchor = {
    ...DOC_ANCHOR,
    project_id: 'prj_other',
    source_version_id: 'sv_other',
    parse_revision_id: 'parse_other',
    block_id: 'block_other',
  };
  assert.equal(verifyAnchor(offChainAnchor, QUOTE), true);
});
