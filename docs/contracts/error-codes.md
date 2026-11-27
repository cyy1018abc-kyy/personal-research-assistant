# 错误码契约（P0 契约冻结）

来源：docs/design/research-assistant-architecture-v0.2.md（下称 v0.2）§8.3，辅以 §7.3、§6.3、§7.4。

**当前状态：契约冻结文档。** 本文只冻结错误码语义与使用规则；错误返回的具体 JSON 结构与逐接口映射 schema 属于后续契约工程，尚未定义。

## 错误码总表（v0.2 §8.3）

"含义"与"允许的下一步"两列为 v0.2 §8.3 原文；"重试口径"按 v0.2 相关章节整理，见下文规则说明。

| 错误码 | 含义 | 允许的下一步 | 重试口径 |
| --- | --- | --- | --- |
| REVISION_CONFLICT | 调用依据的任务修订已变化 | 重新读取状态，再决定新命令 | 可重新发起：先读取当前 revision，再以新的 expected_revision 表达命令；这属于新语义请求，不是复用原幂等键改参数 |
| IDEMPOTENCY_CONFLICT | 同键对应不同语义请求 | 返回原操作线索；不执行新语义 | 不可通过原键重试新语义；如确需执行不同语义，使用新的幂等键与操作身份 |
| ANCHOR_MISMATCH | 引文、范围或 hash 不匹配 | 重新取原文，不自动模糊替换 | 重新取得原文后以正确 span/quote 重新提交；禁止自动模糊"修好"后继续（A06） |
| PARSE_QUALITY_LOW | 关键内容解析质量不足 | 换解析方式或标注缺口 | 以不同解析配置形成新解析修订后重试，或标注缺口；同配置直接重试不解决问题 |
| SCOPE_MISMATCH | 证据与结论的版本/条件不同 | 收窄结论或补证 | 收窄结论范围或补充证据后重试；非瞬态错误 |
| ACCESS_REVOKED | 当前已无权使用资料或提供者 | 停止使用受影响内容，不从缓存绕过 | 重新获得授权（reauthorize）前不可重试；不从缓存绕过 |
| STALE_VALIDATION | 正文、快照或政策已变 | 对新输入重新检查 | 可重试：对变动后的新输入重新验证，形成新 ValidationRun（§7.3、A15） |
| BUDGET_EXHAUSTED | 已达到任务预算 | 交付可用阶段结果或等待追加预算 | 追加预算或接受收窄后的任务规格后继续；非瞬态错误 |
| VALIDATION_BLOCKED | 有不可交付的检查失败 | 返回发现清单，按修复动作处理 | 按发现清单的 repair_action 修复后重新验证；不可通过降低 V0/V1/V4 severity 变成可忽略（§6.3） |
| RESULT_UNKNOWN | 外部动作结果不明 | 进入 reconciling，禁止盲目重放 | 不可盲目重试；先通过 operation.inspect 等方式核对结果，再按核对结论继续（A24） |
| STORAGE_BUSY | 写事务暂不可获得 | 同幂等身份进行有界退避重试 | 可重试：同幂等身份、有界退避（v0.2 §8.3 原文明确） |

## 重试口径的依据边界

- v0.2 §8.3 原文只对 STORAGE_BUSY 给出明确的重试方式（"同幂等身份进行有界退避重试"），只对 RESULT_UNKNOWN 明确禁止盲目重放。其余错误码的"重试口径"列按 §8.3"允许的下一步"与相关用例（A06、A15、A22、A23、A24）整理，最终以实现时的服务语义为准。
- retryable 标志属于错误返回内容（见下节），由服务判定；本文不预设每个错误码的固定 retryable 值。

## 使用规则（v0.2 §8.3 末段及相关章节）

### 错误返回包含什么、不包含什么

| 包含 | 不包含 |
| --- | --- |
| 可公开的对象 ID | 原始凭据 |
| retryable 标志 | 任意文件路径 |
| request_id | 无权访问的资料正文 |
| 修复建议 | — |

### 幂等与重试的边界

- **可重试不意味着可以改参数后继续复用原幂等键**（v0.2 §8.3 末段）。语义变化时使用新的幂等键与新操作身份。
- 相同幂等键和同语义请求返回既有 operation_id；相同键但参数变化返回 IDEMPOTENCY_CONFLICT（§7.4、A23）。
- 已有幂等结果在核验当前访问权限后返回，不能因当前 revision 已变化而先拒绝一次合法重试（§8.1）。
- 幂等键保留期至少覆盖任务及可重试窗口；显式"重新获取"必须使用新操作身份（§7.4）。

### 其他规则

- RESULT_UNKNOWN 进入 reconciling 状态，禁止盲目重放；外部动作结果必须先核对（§8.3、§8.2 operation.inspect、A24）。
- STORAGE_BUSY 重试必须有界退避；SQLite 写入使用短事务，模型调用、网页获取和解析不在写事务里（§7.4）。
- VALIDATION_BLOCKED 的发现清单中，repair_action 使用受限枚举：repair_anchor、revise_claim、add_evidence、resolve_scope、show_conflict、mark_gap、rerender、reauthorize（§6.5）；验证器只返回问题，不自行扩大资料权限或关闭检查项。
- 不能通过降低 severity 把 V0/V1/V4 错误改成可忽略警告（§6.3）。
- 交付前最后检查失败时，任一变化返回 STALE_VALIDATION 或 ACCESS_REVOKED（§7.3）：校验完成后短事务核对 task_revision、manifest hash、policy_epoch 和删除状态，再登记交付记录。

## 与接口的联动

错误码与 15 个最小接口的对应关系（哪些接口在什么条件下返回哪些错误码）的完整映射未在本轮冻结；接口清单与已明确的联动见 [interfaces.md](interfaces.md)。
