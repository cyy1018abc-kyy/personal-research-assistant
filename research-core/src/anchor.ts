// 锚点跨字段校验，执行附录 A 末段列出的、JSON Schema 无法表达的检查
// （docs/design/research-assistant-architecture-v0.2.md）：
//   - start < end 且在块码点范围内；
//   - quote 等于该块在 span 范围的切片；
//   - quote_sha256 与重算的 UTF-8 SHA-256 一致。
// 通过返回 true；任一失败抛 ResearchCoreError（code=ANCHOR_MISMATCH），details.reason
// 区分 span/quote/hash 三类问题，并补充 anchor_id、block_id（§8.3：错误可携带可公开的对象 ID）。
//
// 范围边界（有意不做，避免把未实现的检查写成已保证，见 §10 与附录 B）：
//   - 项目归属与版本链一致性（project_id / source_version_id / parse_revision_id / block_id
//     是否属于同一条链且在获准资料集内）由 Evidence Service 服务层与快照封存检查执行；
//   - locator 结构、quality_flags 取值等结构校验由权威 JSON Schema（contracts/schemas/）
//     与块解析结果管理；
//   - 本函数只对调用方传入的块文本做确定性文本校验，不访问数据库或文件系统。

import { ResearchCoreError } from './errors.ts';
import { verifyQuoteAgainstBlock } from './hash.ts';
import type { EvidenceAnchor } from './types.ts';

/** 校验锚点与其声称的原文块文本一致（附录 A 末段的跨字段检查）。 */
export function verifyAnchor(anchor: EvidenceAnchor, blockText: string): true {
  try {
    return verifyQuoteAgainstBlock(
      blockText,
      anchor.span.start,
      anchor.span.end,
      anchor.quote,
      anchor.quote_sha256,
    );
  } catch (error) {
    if (error instanceof ResearchCoreError) {
      // 补充可公开的对象 ID 便于定位出错的锚点；不携带块原文（§8.3）。
      error.details.anchor_id = anchor.anchor_id;
      error.details.block_id = anchor.block_id;
    }
    throw error;
  }
}
