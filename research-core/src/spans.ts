// 码点 span 工具，镜像 docs/design/research-assistant-architecture-v0.2.md §3.3：
// span 的 start/end 是规范化文本中 Unicode 码点的左闭右开区间（0 ≤ start < end ≤ 块码点长度）。
// 实现一律按码点迭代（Array.from / 字符串迭代器），不得用 UTF-16 code unit 长度冒充码点长度；
// 中文、emoji（含 ZWJ 序列）、组合字符与代理项对的契约样本见 test/spans.test.ts（对应验收用例 A05）。
//
// 孤立代理项（lone surrogate）的处理：字符串迭代器逐码点产出，代理项对（如 𝄞 U+1D11E）
// 合并为一个元素；孤立代理项单独产出，也计 1 个码点位置。本实现不做代理项配对修复或
// 合法标量值校验，因此孤立代理项不会出现 UTF-16 双计，也不会被丢弃或改写。

import { ANCHOR_MISMATCH, ResearchCoreError } from './errors.ts';

/** 文本中的 Unicode 码点数量。注意与 String.length 的 UTF-16 code unit 语义区分。 */
export function codePointLength(s: string): number {
  return Array.from(s).length;
}

/**
 * 按码点左闭右开区间 [start, end) 切片。
 * 区间不合法时抛出与 validateSpan 相同的 ANCHOR_MISMATCH（含相同的 details.reason 取值）。
 */
export function sliceByCodePoints(s: string, start: number, end: number): string {
  validateSpan(s, start, end);
  return Array.from(s).slice(start, end).join('');
}

/**
 * 校验 span 满足 §3.3/§4.1 的约束：start/end 为整数，且 0 ≤ start < end ≤ text 的码点长度。
 * 通过返回 true；违反时抛 ResearchCoreError（code=ANCHOR_MISMATCH）。
 * details.reason 取值：
 *   - 'span_not_integer'：start 或 end 不是整数；
 *   - 'span_out_of_range'：start/end 为负，或超出 text 的码点长度；
 *   - 'span_start_not_before_end'：不满足 start < end。
 * details 只包含 reason、start/end 与码点长度，不包含文本内容（§8.3：错误不携带资料正文）。
 */
export function validateSpan(text: string, start: number, end: number): true {
  const textCodePointLength = codePointLength(text);
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, 'span 的 start/end 必须是整数', {
      details: {
        reason: 'span_not_integer',
        start,
        end,
        text_code_point_length: textCodePointLength,
      },
    });
  }
  if (start < 0 || end < 0 || start > textCodePointLength || end > textCodePointLength) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, 'span 超出块的码点范围', {
      details: {
        reason: 'span_out_of_range',
        start,
        end,
        text_code_point_length: textCodePointLength,
      },
    });
  }
  if (start >= end) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, 'span 必须满足 0 ≤ start < end ≤ 块码点长度', {
      details: {
        reason: 'span_start_not_before_end',
        start,
        end,
        text_code_point_length: textCodePointLength,
      },
    });
  }
  return true;
}
