// 码点 span 的契约测试（v0.2 §3.3；验收用例 A05：引文含中文、emoji、组合字符时按码点验证，
// 不能误用 UTF-16 长度）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ANCHOR_MISMATCH, ResearchCoreError } from '../src/errors.ts';
import { codePointLength, sliceByCodePoints, validateSpan } from '../src/spans.ts';

// §9.1 原文锚点示例的引文：恰有 14 个 Unicode 码点。
const QUOTE = '版本2.1支持本地嵌入模型。';

// 捕获并校验 span 校验失败：code 必须是 ANCHOR_MISMATCH，details.reason 指明具体原因。
function catchSpanError(fn: () => unknown, expectedReason: string): ResearchCoreError {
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

test('§9.1 引文样本：codePointLength === 14', () => {
  assert.equal(codePointLength(QUOTE), 14);
});

test('§9.1 引文样本：sliceByCodePoints 与手工对照一致', () => {
  assert.equal(sliceByCodePoints(QUOTE, 0, 14), QUOTE);
  assert.equal(sliceByCodePoints(QUOTE, 2, 5), '2.1');
  assert.equal(sliceByCodePoints(QUOTE, 5, 9), '支持本地');
  assert.equal(sliceByCodePoints(QUOTE, 12, 14), '型。');
});

test('validateSpan 接受合法区间', () => {
  assert.equal(validateSpan(QUOTE, 0, 14), true);
  assert.equal(validateSpan(QUOTE, 2, 5), true);
});

test('validateSpan 拒绝非整数 start/end', () => {
  catchSpanError(() => validateSpan(QUOTE, 0.5, 14), 'span_not_integer');
  catchSpanError(() => validateSpan(QUOTE, 0, Number.NaN), 'span_not_integer');
  catchSpanError(() => validateSpan(QUOTE, 0, Number.POSITIVE_INFINITY), 'span_not_integer');
});

test('validateSpan 拒绝负起点、超长终点与空区间', () => {
  catchSpanError(() => validateSpan(QUOTE, -1, 14), 'span_out_of_range');
  catchSpanError(() => validateSpan(QUOTE, 0, 15), 'span_out_of_range');
  // 起点本身超出文本长度时优先报越界，而不是 start >= end。
  catchSpanError(() => validateSpan(QUOTE, 15, 20), 'span_out_of_range');
  catchSpanError(() => validateSpan(QUOTE, 5, 5), 'span_start_not_before_end');
  catchSpanError(() => validateSpan(QUOTE, 7, 3), 'span_start_not_before_end');
  // 空文本没有任何合法 span。
  catchSpanError(() => validateSpan('', 0, 1), 'span_out_of_range');
  catchSpanError(() => validateSpan('', 0, 0), 'span_start_not_before_end');
});

test('A05 回归：代理项对 𝄞 按 1 个码点计，UTF-16 计 2', () => {
  const clef = '\u{1D11E}';
  assert.equal(clef.length, 2);
  assert.equal(codePointLength(clef), 1);
  // 回归红线：码点长度不得等于 UTF-16 code unit 长度。
  assert.notEqual(codePointLength(clef), clef.length);
  assert.equal(sliceByCodePoints(clef, 0, 1), clef);
  assert.equal(validateSpan(clef, 0, 1), true);
  catchSpanError(() => validateSpan(clef, 0, 2), 'span_out_of_range');
});

test('A05 回归：ZWJ 家庭 emoji 序列按 7 个码点计，UTF-16 计 11', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
  assert.equal(family.length, 11);
  assert.equal(codePointLength(family), 7);
  assert.equal(sliceByCodePoints(family, 0, 1), '\u{1F468}');
  assert.equal(sliceByCodePoints(family, 1, 2), '\u200D');
  assert.equal(validateSpan(family, 0, 7), true);
  // 若误用 UTF-16 长度 11，end=11 会错误通过；这里必须拒绝。
  catchSpanError(() => validateSpan(family, 0, 11), 'span_out_of_range');
});

test('A05 回归：组合字符按码点计数，span 校验不做 NFC 合并', () => {
  const cafed = 'cafe\u0301'; // e + 组合尖音符
  assert.equal(cafed.length, 5);
  assert.equal(codePointLength(cafed), 5);
  assert.equal(sliceByCodePoints(cafed, 3, 5), 'e\u0301');
  // NFC 合并发生在解析规范化阶段（§3.3）；span 校验不做字符等价或折叠。
  assert.equal(codePointLength('café'), 4);
  assert.notEqual(codePointLength(cafed), codePointLength('café'));
});

test('A05 回归：中文与 emoji 混合样本', () => {
  const mixed = `版本\u{1D11E}更新\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}。`;
  assert.equal(mixed.length, 18);
  assert.equal(codePointLength(mixed), 13);
  assert.notEqual(codePointLength(mixed), mixed.length);
  assert.equal(validateSpan(mixed, 0, 13), true);
  // 回归：UTF-16 长度为 18，若误用则 end=14..18 会错误通过。
  catchSpanError(() => validateSpan(mixed, 0, 14), 'span_out_of_range');
  assert.equal(sliceByCodePoints(mixed, 0, 3), '版本\u{1D11E}');
  assert.equal(sliceByCodePoints(mixed, 2, 3), '\u{1D11E}');
  assert.equal(sliceByCodePoints(mixed, 11, 13), '\u{1F466}。');
});

test('孤立代理项按 1 个码点计，不配对修复、不丢失', () => {
  const lone = 'a\uD800b';
  assert.equal(lone.length, 3);
  assert.equal(codePointLength(lone), 3);
  assert.equal(validateSpan(lone, 0, 3), true);
  assert.equal(sliceByCodePoints(lone, 1, 2), '\uD800');
  assert.equal(codePointLength('\uDE00'), 1);
});

test('span 校验失败的 details 不携带文本内容（§8.3）', () => {
  const error = catchSpanError(() => validateSpan(QUOTE, 0, 99), 'span_out_of_range');
  assert.equal(error.details.start, 0);
  assert.equal(error.details.end, 99);
  assert.equal(error.details.text_code_point_length, 14);
  const serialized = JSON.stringify(error.details);
  assert.ok(!serialized.includes('版本'), 'details 不应包含块原文');
});
