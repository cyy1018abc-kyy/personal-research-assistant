// 类型镜像：权威契约是 contracts/schemas/ 目录（由设计文档冻结的 JSON Schema 承载，
// 见 docs/design/research-assistant-architecture-v0.2.md 附录 A 及后续契约工程），
// 本文件只是代码镜像。两处不一致时以权威契约为准，并同步修订本文件。
// 当前仓库尚未建立 contracts/schemas/，冻结前以 v0.2 附录 A 为准。
//
// 字段命名与附录 A schema 保持一致（snake_case），便于对象直接对应 JSON 记录。

/** EvidenceAnchor 的 span：规范化文本中 Unicode 码点的左闭右开区间（§3.3）。 */
export interface AnchorSpan {
  start: number;
  end: number;
}

/** 质量标记，四个字面量与附录 A quality_flags 的 enum 一一对应；不允许静默丢弃（§4.1）。 */
export type QualityFlag =
  | 'ocr_text'
  | 'low_ocr_quality'
  | 'table_context_required'
  | 'source_map_incomplete';

/** PDF 定位：page_index 从 0 开始（第 7 页为 6）；印刷页码另存 display_page_label，取不到为 null（§3.3）。 */
export interface PdfPageLocator {
  kind: 'pdf_page';
  page_index: number;
  display_page_label: string | null;
}

/** 纯文本块定位：块序号；display_line_start 仅作展示，可选。 */
export interface TextBlockLocator {
  kind: 'text_block';
  block_ordinal: number;
  display_line_start?: number;
}

/** 网页定位：绑定保存的快照与块，不以当前在线 DOM 代替历史定位（§3.3）。 */
export interface WebSnapshotLocator {
  kind: 'web_snapshot';
  snapshot_object_id: string;
  block_ordinal: number;
  heading_path?: string[];
}

/** locator 三型联合，对应附录 A 的 pdfLocator / textLocator / webLocator。 */
export type AnchorLocator = PdfPageLocator | TextBlockLocator | WebSnapshotLocator;

/**
 * EvidenceAnchor，与附录 A 的 required 字段一一对应。
 * 写入口径（§4.1）：anchor_id 由宿主生成；quote_sha256 由宿主重算，不信任调用方给出的值；
 * locator 由块解析结果导出，不由模型自由填写。跨字段检查（span 范围、quote 等于块切片、
 * hash 重算一致）与项目归属/版本链一致性由服务执行，见 src/anchor.ts 的范围说明。
 */
export interface EvidenceAnchor {
  schema_version: '1.0';
  anchor_id: string;
  project_id: string;
  source_version_id: string;
  parse_revision_id: string;
  block_id: string;
  span: AnchorSpan;
  quote: string;
  quote_sha256: string;
  locator: AnchorLocator;
  quality_flags: QualityFlag[];
}

/** 主张类型（§4.2）：reported_fact 不等于已独立验证系统真实行为；inference 必须依赖已有结论修订。 */
export type ClaimKind = 'reported_fact' | 'empirical_result' | 'inference' | 'recommendation';

/** 认识状态（§4.2，由规则计算）：supported 指“在给定范围与复核政策下有支持”，不表示绝对真（§4.3）。 */
export type EpistemicStatus = 'supported' | 'disputed' | 'insufficient' | 'derived';

/** 新鲜度状态（§4.2）：存在版本或时间不匹配时为 review_required，先判断范围能否收窄。 */
export type FreshnessStatus = 'current_in_scope' | 'review_required' | 'out_of_scope';

/** 证据关系候选（§4.3）。 */
export type EvidenceRelation = 'supports' | 'contradicts' | 'qualifies' | 'context_only';

/** 复核方式（§4.3）：结构性规则只能检查文本和位置，不能替代语义支持判断。 */
export type ReviewMethod = 'model' | 'human';

/** 语义复核结果（§4.3）：同模型再次输出“正确”不能作为独立证据。 */
export type ReviewResult = 'passed_model' | 'passed_human' | 'needs_review' | 'rejected';

/**
 * 适用范围（§4.2：“对象、版本、时间、样本或环境、限制条件”）。
 * 注意：§4.2 尚未冻结 scope 的结构化形状，以下字段是按该行描述整理的最小镜像，
 * 各字段的必选性与最终命名以权威契约为准。
 */
export interface ClaimScope {
  /** 适用的对象或组件。 */
  object?: string;
  /** 适用的版本。 */
  version?: string;
  /** 适用的时间范围或时点。 */
  time?: string;
  /** 样本或环境：硬件、数据集、网络条件等。 */
  sample_or_environment?: string;
  /** 其他限制条件。 */
  conditions?: string[];
}

/**
 * ClaimRevision 最小镜像（§4.2）：Claim 是逻辑身份，ClaimRevision 是特定措辞和范围；
 * 修改 statement、scope 或 kind 必须创建新修订，旧证据判断不能自动继承为已通过。
 * task_id、question_id、authored_by、created_at 等其余字段待契约工程冻结后补充。
 */
export interface ClaimRevision {
  claim_revision_id: string;
  statement: string;
  kind: ClaimKind;
  scope: ClaimScope;
  epistemic_status: EpistemicStatus;
  freshness_status: FreshnessStatus;
}
