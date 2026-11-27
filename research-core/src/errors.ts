// 错误码与统一错误类型，镜像 docs/design/research-assistant-architecture-v0.2.md §8.3 的错误语义表。
// 按 §8.3：错误返回包含可公开的对象 ID、retryable、request_id 与修复建议，
// 不包含原始凭据、任意文件路径或无权访问的资料正文。本模块及调用方构造 details 时遵守该边界。

/** §8.3 错误语义表的全部 11 个错误码。 */
export const REVISION_CONFLICT = 'REVISION_CONFLICT' as const;
export const IDEMPOTENCY_CONFLICT = 'IDEMPOTENCY_CONFLICT' as const;
export const ANCHOR_MISMATCH = 'ANCHOR_MISMATCH' as const;
export const PARSE_QUALITY_LOW = 'PARSE_QUALITY_LOW' as const;
export const SCOPE_MISMATCH = 'SCOPE_MISMATCH' as const;
export const ACCESS_REVOKED = 'ACCESS_REVOKED' as const;
export const STALE_VALIDATION = 'STALE_VALIDATION' as const;
export const BUDGET_EXHAUSTED = 'BUDGET_EXHAUSTED' as const;
export const VALIDATION_BLOCKED = 'VALIDATION_BLOCKED' as const;
export const RESULT_UNKNOWN = 'RESULT_UNKNOWN' as const;
export const STORAGE_BUSY = 'STORAGE_BUSY' as const;

export type ErrorCode =
  | typeof REVISION_CONFLICT
  | typeof IDEMPOTENCY_CONFLICT
  | typeof ANCHOR_MISMATCH
  | typeof PARSE_QUALITY_LOW
  | typeof SCOPE_MISMATCH
  | typeof ACCESS_REVOKED
  | typeof STALE_VALIDATION
  | typeof BUDGET_EXHAUSTED
  | typeof VALIDATION_BLOCKED
  | typeof RESULT_UNKNOWN
  | typeof STORAGE_BUSY;

/** 单个错误码的语义与处置提示，文案取自 §8.3 错误语义表。 */
export interface ErrorCodeInfo {
  /**
   * true 仅表示“允许按同一语义原样重试”。按 §8.3 表，只有 STORAGE_BUSY
   * 允许同幂等身份进行有界退避重试；RESULT_UNKNOWN 必须先进入 reconciling
   * 核对结果、禁止盲目重放；其余错误码的“允许的下一步”都需要新输入或用户决策，
   * 不是原样重试。另注：可重试不意味着可以改参数后继续复用原幂等键。
   */
  readonly retryable: boolean;
  /** 错误码代表的含义。 */
  readonly meaning: string;
  /** §8.3 表中允许的下一步。 */
  readonly nextStep: string;
}

/** 错误码 → 语义与处置的映射。retryable 标志以此处为单一权威，与 §8.3 表保持一致。 */
export const ERROR_CODES: Readonly<Record<ErrorCode, ErrorCodeInfo>> = {
  REVISION_CONFLICT: {
    retryable: false,
    meaning: '调用依据的任务修订已变化',
    nextStep: '重新读取状态，再决定新命令',
  },
  IDEMPOTENCY_CONFLICT: {
    retryable: false,
    meaning: '同键对应不同语义请求',
    nextStep: '返回原操作线索；不执行新语义',
  },
  ANCHOR_MISMATCH: {
    retryable: false,
    meaning: '引文、范围或 hash 不匹配',
    nextStep: '重新取原文，不自动模糊替换',
  },
  PARSE_QUALITY_LOW: {
    retryable: false,
    meaning: '关键内容解析质量不足',
    nextStep: '换解析方式或标注缺口',
  },
  SCOPE_MISMATCH: {
    retryable: false,
    meaning: '证据与结论的版本/条件不同',
    nextStep: '收窄结论或补证',
  },
  ACCESS_REVOKED: {
    retryable: false,
    meaning: '当前已无权使用资料或提供者',
    nextStep: '停止使用受影响内容，不从缓存绕过',
  },
  STALE_VALIDATION: {
    retryable: false,
    meaning: '正文、快照或政策已变',
    nextStep: '对新输入重新检查',
  },
  BUDGET_EXHAUSTED: {
    retryable: false,
    meaning: '已达到任务预算',
    nextStep: '交付可用阶段结果或等待追加预算',
  },
  VALIDATION_BLOCKED: {
    retryable: false,
    meaning: '有不可交付的检查失败',
    nextStep: '返回发现清单，按修复动作处理',
  },
  RESULT_UNKNOWN: {
    retryable: false,
    meaning: '外部动作结果不明',
    nextStep: '进入 reconciling，禁止盲目重放',
  },
  STORAGE_BUSY: {
    retryable: true,
    meaning: '写事务暂不可获得',
    nextStep: '同幂等身份进行有界退避重试',
  },
};

export interface ResearchCoreErrorOptions {
  /**
   * 结构化细节。按 §8.3 的错误返回边界，这里只放 reason、可公开的对象 ID
   * 与数值（长度、下标等），不放入资料正文或引文原文。
   */
  readonly details?: Record<string, unknown>;
  /** 覆盖 ERROR_CODES 中的默认 retryable；仅在确有依据时使用。 */
  readonly retryable?: boolean;
}

/** Research Core 的统一错误类型：调用方按 code 决定处置，按 retryable 决定是否原样重试。 */
export class ResearchCoreError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  /**
   * 非只读：anchor.verifyAnchor 等上层校验会在捕获后补充可公开的对象 ID
   * （anchor_id、block_id），再原样抛出，保留原始栈。
   */
  details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, options: ResearchCoreErrorOptions = {}) {
    super(message);
    this.name = 'ResearchCoreError';
    this.code = code;
    this.retryable = options.retryable ?? ERROR_CODES[code].retryable;
    // 复制一份，调用方后续修改传入对象不影响错误已携带的细节。
    this.details = { ...options.details };
  }
}
