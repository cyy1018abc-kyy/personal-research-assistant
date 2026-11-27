// 引文 hash 与引文校验的契约测试（v0.2 §3.3：hash 按 UTF-8 字节计算、不能在检查前自动 trim；
// 验收用例 A06：quote 与原文差一字符 → ANCHOR_MISMATCH，禁止模糊“修好”后继续）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ANCHOR_MISMATCH, ResearchCoreError } from '../src/errors.ts';
import { sha256Hex, verifyQuoteAgainstBlock } from '../src/hash.ts';

// §9.1 原文锚点示例：引文恰有 14 个码点，hash 值已在设计文档中独立验证。
const QUOTE = '版本2.1支持本地嵌入模型。';
const DOC_SHA = '50ecc3a9015b166e139c0b0f28ecc1ffc5524b97f5aca2d067cebfa43afcca7b';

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

test('sha256Hex：§9.1 引文的 UTF-8 SHA-256 与文档示例一致', () => {
  assert.equal(sha256Hex(QUOTE), DOC_SHA);
});

test('sha256Hex：ASCII 与空串的已知值（确认走 UTF-8 字节）', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hash 不 trim：带首尾空白的文本产生不同 hash', () => {
  assert.notEqual(sha256Hex(` ${QUOTE}`), sha256Hex(QUOTE));
  assert.notEqual(sha256Hex(`${QUOTE} `), sha256Hex(QUOTE));
});

test('verifyQuoteAgainstBlock：§9.1 的 span/quote/hash 三元组通过', () => {
  assert.equal(verifyQuoteAgainstBlock(QUOTE, 0, 14, QUOTE, DOC_SHA), true);
});

test('A06：quote 与原文差一个字符 → quote_mismatch', () => {
  const wrongChar = '版本2.1支持本地嵌入模塑。'; // “型”→“塑”
  catchAnchorError(() => verifyQuoteAgainstBlock(QUOTE, 0, 14, wrongChar, DOC_SHA), 'quote_mismatch');

  const missingPeriod = '版本2.1支持本地嵌入模型';
  const error = catchAnchorError(
    () => verifyQuoteAgainstBlock(QUOTE, 0, 14, missingPeriod, DOC_SHA),
    'quote_mismatch',
  );
  assert.equal(error.details.slice_code_point_length, 14);
  assert.equal(error.details.quote_code_point_length, 13);
});

test('A06：hash 改一位 → hash_mismatch（quote 本身正确）', () => {
  const tampered = `${DOC_SHA.slice(0, -1)}c`;
  const error = catchAnchorError(
    () => verifyQuoteAgainstBlock(QUOTE, 0, 14, QUOTE, tampered),
    'hash_mismatch',
  );
  assert.equal(error.details.provided_sha256, tampered);
  assert.equal(error.details.recomputed_sha256, DOC_SHA);
});

test('不 trim：quote 带首空格而原文无 → 必须失败', () => {
  catchAnchorError(
    () => verifyQuoteAgainstBlock(QUOTE, 0, 14, ` ${QUOTE}`, DOC_SHA),
    'quote_mismatch',
  );
});

test('不 trim：两端空白引文在切片恰好去掉空白时也必须失败', () => {
  const blockText = '  alpha  '; // 切片 (2,7) 恰为 'alpha'
  // 若实现先 trim 再比较，' alpha ' 会被错误地判为匹配；这里必须拒绝。
  catchAnchorError(
    () => verifyQuoteAgainstBlock(blockText, 2, 7, ' alpha ', sha256Hex(' alpha ')),
    'quote_mismatch',
  );
  // 范围内的精确匹配不受影响。
  assert.equal(verifyQuoteAgainstBlock(blockText, 2, 7, 'alpha', sha256Hex('alpha')), true);
});

test('检查顺序：span 非法时先报 span 错误，而非 quote/hash 错误', () => {
  catchAnchorError(
    () => verifyQuoteAgainstBlock(QUOTE, 0, 99, '不匹配', 'bad'),
    'span_out_of_range',
  );
});
