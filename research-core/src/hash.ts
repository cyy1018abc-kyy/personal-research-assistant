// 引文 hash 与引文校验，镜像 docs/design/research-assistant-architecture-v0.2.md §3.3：
// 精确引用保存所引文本与 quote_sha256；hash 按该文本 UTF-8 字节计算，不能在检查前自动 trim。
// 引文必须与块中该范围的文本严格相等；失败按 §8.3 ANCHOR_MISMATCH 处理，
// “允许的下一步”是重新取原文，不自动模糊替换（对应验收用例 A06）。

import { createHash } from 'node:crypto';
import { ANCHOR_MISMATCH, ResearchCoreError } from './errors.ts';
import { codePointLength, sliceByCodePoints, validateSpan } from './spans.ts';

/**
 * 计算字符串 UTF-8 字节的 SHA-256，十六进制小写输出。
 * 不做 trim、空白折叠或任何规范化：输入是什么字节，就算什么字节。
 */
export function sha256Hex(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/**
 * 按 §4.1 的写入口径核对引文（宿主重新计算，不信任调用方给出的 hash）：
 *   1. validateSpan 校验 span；
 *   2. quote 必须与 sliceByCodePoints(blockText, start, end) 严格相等（不做 trim）；
 *   3. 重算 sha256Hex(quote) 与 quoteSha256 严格比对。
 * 通过返回 true；任一步失败抛 ResearchCoreError（code=ANCHOR_MISMATCH），
 * details.reason 区分 'quote_mismatch' 与 'hash_mismatch'（span 问题由 validateSpan 抛出，
 * reason 取 'span_not_integer' / 'span_out_of_range' / 'span_start_not_before_end'）。
 *
 * quoteSha256 应为重算值的小写十六进制形式（附录 A 约定 ^[0-9a-f]{64}$）；
 * 格式合法性属结构校验，这里只做严格比对，大小写或格式不符同样判 hash_mismatch。
 * details 不携带块原文或引文原文（§8.3），只含 reason、span 与码点长度、hash 值。
 */
export function verifyQuoteAgainstBlock(
  blockText: string,
  start: number,
  end: number,
  quote: string,
  quoteSha256: string,
): true {
  validateSpan(blockText, start, end);
  const slice = sliceByCodePoints(blockText, start, end);
  if (quote !== slice) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, '引文与块内指定范围的文本不一致（不做 trim 或模糊匹配）', {
      details: {
        reason: 'quote_mismatch',
        start,
        end,
        quote_code_point_length: codePointLength(quote),
        slice_code_point_length: codePointLength(slice),
      },
    });
  }
  const recomputedSha256 = sha256Hex(quote);
  if (quoteSha256 !== recomputedSha256) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, 'quote_sha256 与重算的 UTF-8 SHA-256 不一致', {
      details: {
        reason: 'hash_mismatch',
        start,
        end,
        provided_sha256: quoteSha256,
        recomputed_sha256: recomputedSha256,
      },
    });
  }
  return true;
}
