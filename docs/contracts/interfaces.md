# 接口契约（P0 契约冻结）

来源：docs/design/research-assistant-architecture-v0.2.md（下称 v0.2）§8.1、§8.2，辅以 §7.3、§7.4、§5.2、§8.3。

**当前状态：契约冻结文档。** 本文只冻结公共调用规则与最小接口清单；内部工具接口先按命令和查询设计，本轮不固定 HTTP 路由。OpenClaw 薄插件调用这些接口；未来需要本地 API 时映射到相同业务契约（§8.1）。接口的请求/响应 JSON Schema 尚未定义，属于后续契约工程。

## 1. 公共调用规则（§8.1）

### 1.1 RequestContext 与 payload 分离

可信 RequestContext 由**宿主身份验证与会话绑定**生成，与模型可填写的 payload **分离**。

| 字段 | 含义 |
| --- | --- |
| principal_id | 主体身份 |
| project_id | 项目范围 |
| grants | 授权 |
| policy_epoch | 策略纪元 |
| request_id | 请求标识（传输噪声，不参与语义 hash） |

来源、资料集和任务 ID 均需再检查归属，不能只信任上下文有某个 project_id。调用方不能用 body 中的 project_id 冒充身份（§5.2）。

### 1.2 幂等、修订与异步

| 规则 | 内容 |
| --- | --- |
| 幂等键 | 写命令携带 idempotency_key |
| 修订预期 | 更新已有任务或计划时携带 expected_revision |
| 返回内容 | 服务返回新 revision、operation_id 或不可变结果 ID |
| 异步模式 | 耗时命令先返回 accepted，再通过 operation.inspect 查询；**accepted 不能显示成 completed** |
| 修订区分 | 修订号区分 task.spec_revision 与 task.control_revision：前者随目标、问题或政策选择改变，后者随运行控制命令改变 |
| expected_revision 口径 | expected_revision 对应 **control_revision**；涉及修改规格时另带 expected_spec_revision |
| 后台作业 | 后台作业的独立结果用 operation 身份和租约 generation 控制，不因同任务的另一份资料解析完成就整批失效；用户修改资料范围、授权撤回或取消时提升受影响作业 generation |
| 语义 hash | 请求语义 hash 基于版本化的规范化业务字段计算，排除 request_id 等传输噪声；预期修订参与命令语义 |
| 幂等结果返回 | 已有幂等结果在核验当前访问权限后返回，不能因当前 revision 已变化而先拒绝一次合法重试 |

### 1.3 租约与迟到结果（§7.4）

- 工作进程以 lease_generation 作为防旧结果令牌；提交时必须匹配当前作业租约 generation、仍有效的输入规格和授权；进程暂停后恢复也不能提交过期结果。
- 同任务中无关作业的完成不使本作业失效；取消或改变相关输入时递增 generation，使迟到回执失效。
- 相同幂等键和同语义请求返回既有 operation_id；相同键但参数变化返回冲突（IDEMPOTENCY_CONFLICT）。幂等键保留期至少覆盖任务及可重试窗口；显式"重新获取"必须使用新操作身份。

## 2. 最小接口清单（§8.2）

下表"核心输入""输出与完成条件"两列为 v0.2 §8.2 原文；"返回 operation_id"一列标注该接口是否按 §8.2 明确返回 operation_id（仅 source.ingest 与 report.validate 两处明确写出）。

| 接口 | 核心输入 | 输出与完成条件 | 返回 operation_id |
| --- | --- | --- | --- |
| research.create | goal、questions、corpus_ids、as_of、policy、budget | task_id、spec_revision；范围已登记 | 否（直接返回结果 ID） |
| research.revise | task_id、expected_revision、spec_patch | 新规格修订；已 sealed 快照不原地更改 | 否 |
| research.inspect | task_id | 运行状态、问题覆盖、预算、检查点与缺口 | 否（查询） |
| source.ingest | task_id、受控 upload_ref 或获准 URI | operation_id；完成后返回内容与解析修订 ID | **是** |
| evidence.search | task_id、question_id、query、版本范围、limit | 原文包、检索记录与当前访问检查结果 | 否（同步返回） |
| evidence.anchor.create | task_id、block_id、span、quote | 经原文核对的 anchor_id；拒绝伪引文 | 否 |
| claim.propose | task_id、question_id、kind、statement、scope | 新 claim_revision_id，默认待证据检查 | 否 |
| evidence.link.propose | claim_revision_id、anchor_ids、relation | 新关系修订；模型不能把 review_method 填成人工 | 否 |
| snapshot.seal | task_id、expected_revision、选中修订集合 | snapshot_id、manifest_hash；关系校验通过 | 否 |
| report.compose | sealed snapshot_id、report_template_id | report_revision_id、tree_hash、产物清单；仍是 draft | 否 |
| report.validate | report_revision_id、validation_policy_id | operation_id；结束后产生 ValidationRun | **是** |
| report.deliver | report_revision_id、validation_run_id、expected_revision | 交付结果；政策和 manifest 最后核对通过 | 否 |
| research.resume | task_id、expected_revision | 恢复决策；未知外部结果先核对 | 否 |
| research.cancel | task_id、expected_revision | 停止调度、提升 generation、清理工作进程 | 否 |
| operation.inspect | operation_id | accepted/running/succeeded/failed/reconciling/cancelled | 否（查询） |

管理命令边界（§8.2 末段）：删除与授权变更是管理命令，不向研究模型直接暴露；它们由明确用户操作驱动。可以支持用户自然语言发起，但最终范围由服务解析、展示并按已授权政策执行。

异步说明：除上表两处明确返回 operation_id 的接口外，§8.1 的一般规则是"耗时命令先返回 accepted，再通过 operation.inspect 查询"；哪些其余接口按耗时命令实现由服务实现决定，本轮不额外指派。

## 3. 与错误码的联动

错误码语义见 [error-codes.md](error-codes.md)。下表为按 v0.2 已明确语义整理的联动关系；**v0.2 未做逐接口的错误码枚举**，标注"推导"的行为以实现时服务语义为准。

| 接口 | 已明确的联动 | 依据 |
| --- | --- | --- |
| 全部写命令 | IDEMPOTENCY_CONFLICT（同键不同语义）、STORAGE_BUSY（写事务暂不可获得） | §8.3、§7.4 |
| 携带 expected_revision 的命令（research.revise、snapshot.seal、report.deliver、research.resume、research.cancel） | REVISION_CONFLICT（调用依据的任务修订已变化） | §8.3 |
| source.ingest | PARSE_QUALITY_LOW（关键内容解析质量不足）；网页获取等外部动作结果不明时 RESULT_UNKNOWN | §8.3 |
| evidence.search | 先执行访问与项目过滤，再暴露候选；检索完成时和结果发送前重新检查策略版本（无权候选丢弃） | §5.2 |
| evidence.anchor.create | ANCHOR_MISMATCH（引文、范围或 hash 不匹配；拒绝伪引文） | §8.2、§8.3、A06 |
| claim.propose / evidence.link.propose | SCOPE_MISMATCH（证据与结论的版本/条件不同） | §8.3、A10 |
| snapshot.seal | 推断依赖成环时写入失败，不进入 sealed 快照（关系校验不通过） | §8.2、A13 |
| report.validate | VALIDATION_BLOCKED（有不可交付的检查失败，返回发现清单）；结束后产生 ValidationRun | §8.2、§8.3 |
| report.deliver | 交付前短事务核对 task_revision、manifest hash、policy_epoch 和删除状态；任一变化返回 STALE_VALIDATION 或 ACCESS_REVOKED | §7.3 |
| 预算相关命令 | BUDGET_EXHAUSTED（已达到任务预算，交付可用阶段结果或等待追加预算） | §8.3 |
| operation.inspect | RESULT_UNKNOWN 对应的 reconciling 状态在此查询 | §8.2、§8.3、A24 |

通用规则：错误返回包含可公开的对象 ID、retryable、request_id 和修复建议；不包含原始凭据、任意文件路径或无权访问的资料正文。可重试不意味着可以改参数后继续复用原幂等键（§8.3）。

## 4. 尚未覆盖

各接口的请求/响应 JSON Schema、错误响应的具体结构、HTTP 或其他传输绑定、删除与授权管理命令的具体签名未在本轮冻结，属于后续契约工程（v0.2 附录 B）。
