// 错误码表的契约测试（v0.2 §8.3）：11 个错误码、retryable 标志与统一错误类型。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCESS_REVOKED,
  ANCHOR_MISMATCH,
  BUDGET_EXHAUSTED,
  ERROR_CODES,
  IDEMPOTENCY_CONFLICT,
  PARSE_QUALITY_LOW,
  REVISION_CONFLICT,
  ResearchCoreError,
  RESULT_UNKNOWN,
  SCOPE_MISMATCH,
  STALE_VALIDATION,
  STORAGE_BUSY,
  VALIDATION_BLOCKED,
} from '../src/errors.ts';

const ALL_CODES = [
  REVISION_CONFLICT,
  IDEMPOTENCY_CONFLICT,
  ANCHOR_MISMATCH,
  PARSE_QUALITY_LOW,
  SCOPE_MISMATCH,
  ACCESS_REVOKED,
  STALE_VALIDATION,
  BUDGET_EXHAUSTED,
  VALIDATION_BLOCKED,
  RESULT_UNKNOWN,
  STORAGE_BUSY,
];

test('ERROR_CODES 恰好包含 §8.3 的 11 个错误码，与导出常量一一对应', () => {
  assert.equal(ALL_CODES.length, 11);
  assert.deepEqual(Object.keys(ERROR_CODES).sort(), [...ALL_CODES].sort());
  for (const code of ALL_CODES) {
    assert.ok(ERROR_CODES[code].meaning.length > 0, `${code} 缺少 meaning`);
    assert.ok(ERROR_CODES[code].nextStep.length > 0, `${code} 缺少 nextStep`);
  }
});

test('retryable 标志与 §8.3 一致：仅 STORAGE_BUSY 允许原样重试', () => {
  for (const code of ALL_CODES) {
    assert.equal(ERROR_CODES[code].retryable, code === STORAGE_BUSY, `${code} 的 retryable 不符`);
  }
  // §8.3 关键语义抽样锚定，防止文案漂移。
  assert.ok(ERROR_CODES.RESULT_UNKNOWN.nextStep.includes('禁止盲目重放'));
  assert.ok(ERROR_CODES.VALIDATION_BLOCKED.nextStep.includes('发现清单'));
  assert.ok(ERROR_CODES.STORAGE_BUSY.nextStep.includes('有界退避'));
});

test('ResearchCoreError：code/retryable 默认取自 ERROR_CODES', () => {
  const busy = new ResearchCoreError(STORAGE_BUSY, '写事务暂不可获得');
  assert.ok(busy instanceof Error);
  assert.equal(busy.name, 'ResearchCoreError');
  assert.equal(busy.code, STORAGE_BUSY);
  assert.equal(busy.retryable, true);
  assert.deepEqual(busy.details, {});

  const mismatch = new ResearchCoreError(ANCHOR_MISMATCH, '引文不匹配');
  assert.equal(mismatch.code, ANCHOR_MISMATCH);
  assert.equal(mismatch.retryable, false);
});

test('ResearchCoreError：details 复制传入对象，retryable 可显式覆盖', () => {
  const source = { reason: 'quote_mismatch' };
  const error = new ResearchCoreError(ANCHOR_MISMATCH, '引文不匹配', { details: source });
  source.reason = 'mutated';
  assert.equal(error.details.reason, 'quote_mismatch');
  // 上层校验可补充可公开的对象 ID（见 src/anchor.ts）。
  error.details.block_id = 'block_demo_07';
  assert.equal(error.details.block_id, 'block_demo_07');

  const suppressed = new ResearchCoreError(STORAGE_BUSY, '不重试', { retryable: false });
  assert.equal(suppressed.retryable, false);
});
