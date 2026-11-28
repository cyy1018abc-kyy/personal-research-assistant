// 确定性 JSON 序列化与稳定 hash（v0.2 §5.1）：
// "确定性序列化明确排序对象键、按约定排序集合，拒绝 NaN 和无效 Unicode；
//  不能直接对顺序不稳定的普通 JSON 文本计算身份。"
// 本模块是 snapshot.seal（§5.1）与报告树/引用清单 hash（§6.2）的公共底座，
// 全部为纯函数，不访问数据库、文件或网络。
//
// 本实现采用的确定性约定（§5.1 的"明确排序"在此落定，调用方无需再排序对象键）：
//   - 对象键：递归按 UTF-16 code unit 升序（Array.prototype.sort 对字符串的默认序）输出；
//   - 数组：保持给定顺序（数组语义本身有序）；集合类数组（如快照引用的 id 集合）
//     由调用方先用 sortIds 按同一约定排序后再序列化；
//   - 字符串：按 JSON 转义输出；含孤立代理项（无效 Unicode，不成对的 high/low surrogate）时拒绝；
//   - 数字：仅接受有限数值，NaN / ±Infinity 拒绝；
//   - undefined、函数、symbol、bigint、非普通对象（Map/Set/Date/RegExp、类实例等）拒绝；
//     仅接受普通对象（原型为 Object.prototype 或 null），避免 toJSON 等不确定行为。
//
// 失败一律抛 ResearchCoreError（code=VALIDATION_BLOCKED，§8.3），details.reason 区分原因：
//   'non_finite_number' / 'invalid_unicode' / 'undefined_value' / 'unsupported_type' /
//   'circular_reference' / 'ids_not_strings' / 'invalid_timestamp'。
// details 只携带 JSON 路径（path）、类型名与字段名，不携带字符串内容
// （§8.3：错误返回不包含资料正文与无权访问的内容）。

import { sha256Hex } from './hash.ts';
import { ResearchCoreError, VALIDATION_BLOCKED } from './errors.ts';

/** 判断对象原型是否为普通对象（Object.prototype 或 null），排除 Map/Set/Date/类实例等。 */
function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 检查字符串是否含有孤立代理项（无效 Unicode）：
 * high surrogate（U+D800–U+DBFF）后必须紧跟 low surrogate（U+DC00–U+DFFF），
 * low surrogate 前必须是 high surrogate。成对的代理项（如 𝄞 U+1D11E）是合法的。
 * 与 spans.ts 的码点语义一致：本检查不做配对修复或改写，直接拒绝。
 */
function containsLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const unit = s.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1; // 成对代理项跳过 low surrogate
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true; // 前面没有 high surrogate 的 low surrogate
    }
  }
  return false;
}

/** 递归序列化；path 用于在 details 中定位出错位置（不含内容）。 */
function canonicalize(value: unknown, path: string, seen: Set<object>): string {
  switch (typeof value) {
    case 'string': {
      if (containsLoneSurrogate(value)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '字符串含孤立代理项（无效 Unicode），拒绝参与确定性序列化', {
          details: { reason: 'invalid_unicode', path },
        });
      }
      return JSON.stringify(value);
    }
    case 'number': {
      if (!Number.isFinite(value)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '数值不是有限数（NaN/Infinity），拒绝参与确定性序列化', {
          details: { reason: 'non_finite_number', path, value_text: String(value) },
        });
      }
      return JSON.stringify(value);
    }
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object': {
      if (value === null) {
        return 'null';
      }
      if (seen.has(value)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '输入含循环引用，拒绝参与确定性序列化', {
          details: { reason: 'circular_reference', path },
        });
      }
      if (Array.isArray(value)) {
        seen.add(value);
        const parts = value.map((item, index) => canonicalize(item, `${path}[${index}]`, seen));
        seen.delete(value);
        return `[${parts.join(',')}]`;
      }
      if (!isPlainObject(value)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '仅接受普通对象参与确定性序列化', {
          details: {
            reason: 'unsupported_type',
            path,
            type: (value as object).constructor?.name ?? 'object',
          },
        });
      }
      seen.add(value);
      // 对象键按 UTF-16 code unit 升序排序后输出（§5.1：明确排序对象键）。
      const keys = Object.keys(value).sort();
      const record = value as Record<string, unknown>;
      const parts = keys.map((key) => {
        if (containsLoneSurrogate(key)) {
          throw new ResearchCoreError(VALIDATION_BLOCKED, '对象键含孤立代理项（无效 Unicode）', {
            details: { reason: 'invalid_unicode', path },
          });
        }
        const childPath = path === '$' ? `$.${key}` : `${path}.${key}`;
        return `${JSON.stringify(key)}:${canonicalize(record[key], childPath, seen)}`;
      });
      seen.delete(value);
      return `{${parts.join(',')}}`;
    }
    case 'undefined':
      throw new ResearchCoreError(VALIDATION_BLOCKED, 'undefined 不能参与确定性序列化（普通 JSON.stringify 会静默丢弃）', {
        details: { reason: 'undefined_value', path },
      });
    default:
      // function / symbol / bigint 等无法确定性表达为 JSON 的类型。
      throw new ResearchCoreError(VALIDATION_BLOCKED, '输入类型不能参与确定性序列化', {
        details: { reason: 'unsupported_type', path, type: typeof value },
      });
  }
}

/**
 * 确定性 JSON 序列化（§5.1）：对象键按 UTF-16 code unit 升序递归排序，
 * 数组保持给定顺序；拒绝 NaN/±Infinity、undefined、函数/symbol/bigint、
 * 非普通对象、循环引用与孤立代理项。失败抛 VALIDATION_BLOCKED（details.reason 区分原因）。
 */
export function canonicalJsonStringify(value: unknown): string {
  return canonicalize(value, '$', new Set());
}

/**
 * 稳定 hash（§5.1）：stableHash(value) = sha256Hex(canonicalJsonStringify(value))。
 * 相同内容、不同键插入顺序得到相同 hash；数组顺序敏感（集合请先用 sortIds 排序）。
 */
export function stableHash(value: unknown): string {
  return sha256Hex(canonicalJsonStringify(value));
}

/**
 * 集合排序助手（§5.1："按约定排序集合"）：返回按 UTF-16 code unit 升序的新数组，
 * 不去重、不修改入参（重复 id 由 snapshot.seal 的 duplicate 检查负责，这里保持中性）。
 * 元素不是字符串时抛 VALIDATION_BLOCKED（reason='ids_not_strings'）。
 */
export function sortIds(ids: readonly string[]): string[] {
  for (const id of ids) {
    if (typeof id !== 'string') {
      throw new ResearchCoreError(VALIDATION_BLOCKED, 'id 集合的元素必须全部是字符串', {
        details: { reason: 'ids_not_strings' },
      });
    }
  }
  return [...ids].sort();
}

/** ISO-8601 时间戳格式（UTC 或带时区偏移），用于 created_at / reviewed_at / sealed_at 等字段。 */
const ISO_8601_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * 校验时间戳为 ISO-8601 格式（确定性记录字段的基本卫生检查，§5.1 sealed_at 等）。
 * 通过返回 true；否则抛 VALIDATION_BLOCKED（reason='invalid_timestamp'，details.field 标明字段）。
 */
export function assertIso8601Timestamp(value: string, field: string): true {
  if (typeof value !== 'string' || !ISO_8601_TIMESTAMP_RE.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `时间戳字段 ${field} 不是合法的 ISO-8601 格式`, {
      details: { reason: 'invalid_timestamp', field },
    });
  }
  return true;
}
