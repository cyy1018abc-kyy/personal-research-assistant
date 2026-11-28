// 确定性序列化的契约测试（v0.2 §5.1：确定性序列化明确排序对象键、按约定排序集合，
// 拒绝 NaN 和无效 Unicode；不能直接对顺序不稳定的普通 JSON 文本计算身份）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ResearchCoreError, VALIDATION_BLOCKED } from '../src/errors.ts';
import { canonicalJsonStringify, sortIds, stableHash } from '../src/canonical.ts';

/** 捕获并校验 ResearchCoreError 的 code 与 details.reason，返回错误供进一步断言。 */
function catchCanonicalError(fn: () => unknown, expectedReason: string): ResearchCoreError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ResearchCoreError, '应抛出 ResearchCoreError');
  assert.equal(caught.code, VALIDATION_BLOCKED);
  assert.equal(caught.details.reason, expectedReason);
  return caught;
}

test('§5.1：键插入顺序不同的相同内容得到相同 canonical 文本与相同 hash', () => {
  const a = { zeta: 1, alpha: { m: [1, 2], b: 'x' }, mid: true };
  const b = { mid: true, alpha: { b: 'x', m: [1, 2] }, zeta: 1 };
  assert.equal(canonicalJsonStringify(a), canonicalJsonStringify(b));
  assert.equal(stableHash(a), stableHash(b));
});

test('canonicalJsonStringify：对象键按 UTF-16 code unit 升序输出', () => {
  assert.equal(canonicalJsonStringify({ b: 1, a: 2 }), '{"a":2,"b":1}');
  // 嵌套对象同样排序；数组保持给定顺序。
  assert.equal(canonicalJsonStringify({ d: [3, 1, 2], c: { y: 1, x: 2 } }), '{"c":{"x":2,"y":1},"d":[3,1,2]}');
});

test('§5.1：NaN / Infinity / -Infinity 被拒绝（reason=non_finite_number）', () => {
  catchCanonicalError(() => canonicalJsonStringify({ v: Number.NaN }), 'non_finite_number');
  catchCanonicalError(() => canonicalJsonStringify({ v: Number.POSITIVE_INFINITY }), 'non_finite_number');
  catchCanonicalError(() => canonicalJsonStringify({ v: Number.NEGATIVE_INFINITY }), 'non_finite_number');
  catchCanonicalError(() => stableHash([1, Number.NaN]), 'non_finite_number');
  // 普通有限数正常序列化。
  assert.equal(canonicalJsonStringify({ v: 1.5 }), '{"v":1.5}');
});

test('§5.1：undefined 被拒绝（reason=undefined_value），不静默丢弃', () => {
  catchCanonicalError(() => canonicalJsonStringify(undefined), 'undefined_value');
  catchCanonicalError(() => canonicalJsonStringify({ a: undefined }), 'undefined_value');
  catchCanonicalError(() => canonicalJsonStringify([1, undefined]), 'undefined_value');
});

test('§5.1：函数 / symbol / bigint / 非普通对象被拒绝（reason=unsupported_type）', () => {
  catchCanonicalError(() => canonicalJsonStringify({ f: () => 1 }), 'unsupported_type');
  catchCanonicalError(() => canonicalJsonStringify({ s: Symbol('x') }), 'unsupported_type');
  catchCanonicalError(() => canonicalJsonStringify({ n: 1n }), 'unsupported_type');
  catchCanonicalError(() => canonicalJsonStringify(new Map([['a', 1]])), 'unsupported_type');
  catchCanonicalError(() => canonicalJsonStringify(new Date(0)), 'unsupported_type');
  class Wrapper {
    value = 1;
  }
  catchCanonicalError(() => canonicalJsonStringify(new Wrapper()), 'unsupported_type');
});

test('§5.1：字符串中的孤立代理项被拒绝（reason=invalid_unicode），成对代理项合法', () => {
  // 𝄞 (U+1D11E) 是合法的代理项对；孤立 high/low surrogate 是无效 Unicode。
  assert.equal(canonicalJsonStringify({ music: '𝄞' }), '{"music":"𝄞"}');
  catchCanonicalError(() => canonicalJsonStringify({ bad: 'a\uD800b' }), 'invalid_unicode');
  catchCanonicalError(() => canonicalJsonStringify({ bad: '\uDC00' }), 'invalid_unicode');
  // 无效 Unicode 不论藏得多深都要被拒绝。
  const error = catchCanonicalError(
    () => canonicalJsonStringify({ outer: { inner: ['ok', '\uDFFF'] } }),
    'invalid_unicode',
  );
  assert.equal(error.details.path, '$.outer.inner[1]');
  // 对象键中的孤立代理项同样拒绝。
  catchCanonicalError(() => canonicalJsonStringify({ '\uD800': 1 }), 'invalid_unicode');
});

test('循环引用被拒绝（reason=circular_reference）', () => {
  const value: Record<string, unknown> = { a: 1 };
  value['self'] = value;
  catchCanonicalError(() => canonicalJsonStringify(value), 'circular_reference');
});

test('数组顺序敏感：相同元素不同顺序得到不同 hash（数组语义有序）', () => {
  const a = ['elr_02', 'elr_01'];
  const b = ['elr_01', 'elr_02'];
  assert.notEqual(stableHash({ ids: a }), stableHash({ ids: b }));
});

test('sortIds：按 UTF-16 code unit 升序返回新数组，配合集合序列化消除顺序噪声', () => {
  const sorted = sortIds(['elr_02', 'elr_01', 'elr_10']);
  assert.deepEqual(sorted, ['elr_01', 'elr_02', 'elr_10']);
  // 不修改入参。
  assert.deepEqual(sortIds(['b', 'a']), ['a', 'b']);
  // 集合先排序再 hash：不同输入顺序 → 相同 hash（§5.1"按约定排序集合"）。
  assert.equal(stableHash({ ids: sortIds(['elr_02', 'elr_01']) }), stableHash({ ids: sortIds(['elr_01', 'elr_02']) }));
  // 非字符串元素拒绝。
  catchCanonicalError(() => sortIds([1, 2] as unknown as string[]), 'ids_not_strings');
  // sortIds 不去重：重复成员保持重复（重复检测由 snapshot.seal 负责）。
  assert.deepEqual(sortIds(['a', 'a', 'b']), ['a', 'a', 'b']);
});

test('§5.1：嵌套结构与特殊字符的确定性（引号、换行、中文）', () => {
  const value = { quote: '版本2.1支持本地嵌入模型。\n"quoted"\t制表', flags: ['ocr_text'] };
  assert.equal(
    canonicalJsonStringify(value),
    '{"flags":["ocr_text"],"quote":"版本2.1支持本地嵌入模型。\\n\\"quoted\\"\\t制表"}',
  );
  assert.equal(stableHash(value), stableHash({ flags: ['ocr_text'], quote: '版本2.1支持本地嵌入模型。\n"quoted"\t制表' }));
});

test('stableHash：已知向量的 SHA-256（锁定实现，防漂移）', () => {
  // canonicalJsonStringify({"a":1,"b":[true,null,"x"]}) === '{"a":1,"b":[true,null,"x"]}'
  assert.equal(
    stableHash({ b: [true, null, 'x'], a: 1 }),
    'eca8cfb31ab74533e1eb2f4c74d2d55dfe3c79ac704787e54be8647ea7777eb1',
  );
});
