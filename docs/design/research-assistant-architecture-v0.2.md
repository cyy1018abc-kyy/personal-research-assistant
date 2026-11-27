# 个人研究与知识管理智能体：详细方案 v0.2

> 公开归档副本 · [文档索引](../README.md)
> 本文件保留编写时的设计与实现状态；当前功能以仓库代码、测试和项目说明为准。

日期：2026-11-27  
阶段：详细设计；供开发评审。  
前置版本：research-assistant-architecture-v0.1.md。  
本轮范围：资料与证据数据模型、报告验证协议、接口契约、更新与恢复流程。继续沿用个人 AI 助理、本地私有化、研究与知识管理优先的目标；不选择硬件，不部署，不实现业务服务。

## 1. 本轮冻结的设计决定

沿用 **OpenClaw + Research Core + 原生个人记忆 + 资料证据库 + 受限执行器**。本轮没有增加新的 Agent 框架。

Research Core 是拟开发的模块化单体；OpenClaw 持有主 Agent 推理循环，Research Core 管理研究业务状态与确定性约束。本文所有 research.* 等接口均为拟新增契约，不宣称上游已有同名功能。

| 编号 | 设计决定 | 解决的问题 |
| --- | --- | --- |
| D01 | 引用锚定不可变解析块，不锚定检索 chunk | 分块、embedding 和重排调整后，旧引用仍可解析 |
| D02 | 将资料获取记录与内容版本分开 | 同内容多次获取保留时间记录，而不重复产生内容版本 |
| D03 | 结论、证据判断、报告分别修订 | 修改一句结论后不能沿用针对旧措辞的复核结果 |
| D04 | 区分证据状态、适用范围、复核方式 | 有引用、适用条件成立、人工复核是不同事实 |
| D05 | 报告先生成受约束的结构树，再渲染 | 让事实句、表格单元与引用关系可检查 |
| D06 | 报告绑定研究快照与验证记录 | 验证通过后再编辑正文，必须重新验证 |
| D07 | “完整交付”和“阶段交付”使用不同结果状态 | 缺资料时能交付有用结果，不伪装任务已全部完成 |
| D08 | 新版本标记待复核，不自动覆盖旧结论 | 新资料出现不等于旧资料错误 |
| D09 | 当前访问策略和删除标记优先于历史快照 | 历史引用可追溯不能成为恢复已删除内容的旁路 |
| D10 | 业务写入单一归口，原生状态不直接访问 | 降低 OpenClaw 升级耦合，避免多个状态权威 |

### 1.1 对 v0.1 的明确修订

v0.1 中 EvidenceLink 通过 chunk_id 定位，v0.2 改为通过 EvidenceAnchor 定位，chunk_id 仅用于检索诊断。v0.1 的 supported 不再同时承担语义复核完成的含义。

验收指标也做修订：“有依据”和“明确说证据不足”分开计数，不能通过对所有问题弃答来获得高覆盖率。

## 2. 设计分层与模块所有权

| 模块 | 读取 | 写入 | 不得承担的职责 |
| --- | --- | --- | --- |
| OpenClaw 适配器 | 可信身份、会话与用户请求 | 业务调用与会话关联 | 不直连研究数据库，不替任务授权 |
| Task Service | 任务规格、作业与预算 | 规格修订、运行状态、检查点 | 不生成或篡改资料原文 |
| Source Service | 获准导入对象与获取回执 | 来源、获取记录、内容版本 | 不把网页正文当宿主指令 |
| Parse Worker | 单次任务获准的原始对象 | 临时解析包与质量报告 | 不登记最终结论，不访问任意目录 |
| Evidence Service | 解析块与候选主张 | 锚点、结论修订、证据与推导关系 | 不决定网络权限，不直接发布报告 |
| Retrieval Service | 有权访问的索引与资料目录 | 检索运行记录、派生索引 | 不改变原文与已登记锚点 |
| Report Service | 固定的研究快照 | 结构树、渲染产物与修订记录 | 不引用未登记来源，不自动声称验证通过 |
| Validation Service | 快照、报告树、原文片段 | 检查发现、复核记录、验收判定 | 不因文字流畅而跳过证据检查 |
| Policy Service | 可信配置、授权与删除状态 | 策略版本、撤回与删除事件 | 不接受模型提供的最终权限判定 |

业务数据表只由 Research Core 的服务接口修改。工作进程返回结果包，宿主校验后登记；模型输出视为候选输入。

## 3. 资料模型：来源、内容、解析和索引

### 3.1 来源与版本

| 对象 | 关键字段 | 不变量 |
| --- | --- | --- |
| Project | project_id、policy_epoch、created_at | 跨项目引用必须显式复制或授权，不能借 ID 绕过边界 |
| Corpus | corpus_id、project_id、name、revision | 资料集成员变化使 revision 增加 |
| Source | source_id、project_id、origin_type、canonical_uri、publisher、upstream_source_id | URI 是身份线索，不是内容版本；转载关系可未知 |
| Acquisition | acquisition_id、source_id、observed_at、effective_uri、response_metadata、source_version_id | 每次实际获取保留独立回执；发布时间未知则为空 |
| ContentObject | object_id、project_id、sha256、byte_length、media_type、object_state | 内容按原始字节计算 hash；对象地址只由宿主解析 |
| SourceVersion | source_version_id、source_id、object_id、version_label、first_observed_at | 同来源同内容对象复用版本；来源和版本 ID 均不可由模型指定 |
| ParseRevision | parse_revision_id、source_version_id、parser_build、normalizer_version、config_hash、quality | 同一原始内容用不同解析器处理，产生独立解析修订 |
| DocumentBlock | block_id、parse_revision_id、ordinal、block_type、text、text_sha256、locator、source_map | 已被引用后不原地改文本或定位；修正产生新解析修订 |
| IndexBuild | index_build_id、corpus_revision、parser_set、chunker_build、tokenizer_build、embedding_build、status | ready 前不切换；索引失效不删除原始引用 |
| RetrievalChunk | chunk_id、index_build_id、block_ranges、index_text | 派生、可重建；不能成为报告唯一引用位置 |

没有发布时间不等于获取日就是发布时间。资料描述的事件时间、文档发布时间、实际获取时间分别记录。

来源归一化只做经过验证的重定向和已知追踪参数处理，不擅自移除可能改变内容的 query 参数。相同内容的转载可以共享去重线索，但不据此断定来源独立；source lineage 需要单独记录。

### 3.2 去重与访问边界

首版在项目内按原始字节 hash 去重，不做跨项目内容对象共享。外部 API 使用不透明 ID；内容 hash 不作为访问凭证，文件对象不能由可猜测路径直接获取。

跨项目导入同一资料时建立新的项目对象身份。首版以简单的复制或项目内去重换取清晰的删除与授权边界；全局去重留待实际容量压力出现后再设计。

### 3.3 解析块与原文映射

解析输出尽量采用段落、标题、列表项、表格单元和图片说明等稳定块。分块用于检索时可以拼接相邻块，但保留每一段对应的 block_id 与范围。

规范化文本约定：Unicode NFC、统一换行为 LF；不折叠内部空格，不改变数字、单位、标点或大小写。原始文件与转换映射同时保留。需要更宽松的检索规范化时，只修改 index_text。

span 的 start/end 是规范化文本中 Unicode 码点的左闭右开区间。TypeScript 实现不得直接用 UTF-16 code unit 长度冒充码点长度；以包含中文、emoji 和组合字符的契约样本验证。

PDF locator 记录从 0 开始的 page_index，印刷页码另存 display_page_label；坐标以页面为单位，并记录旋转与坐标系。网页定位绑定保存的快照与块，不以当前在线 DOM 代替历史定位。Markdown 定位绑定文件版本，行号只作展示。

精确引用必须保存所引文本与 quote_sha256；hash 按该文本 UTF-8 字节计算，不能在检查前自动 trim。OCR 引文需展示为 OCR 文本，并记录相关页图；数字或公式不确定时进入复核。

表格证据必须保留表名、行列标题、单位及相关单元位置。单个“20”即使匹配成功，也不足以支持“成本下降20%”。

### 3.4 关键数据关系

```mermaid
flowchart TB
    S["来源 Source"] --> SV["内容版本 SourceVersion"]
    AC["获取记录 Acquisition"] --> SV
    SV --> P["解析修订 ParseRevision"]
    P --> B["原文块 DocumentBlock"]
    B --> A["证据锚点 EvidenceAnchor"]
    B --> I["派生检索 chunk"]
    A --> E["证据判断与关系修订"]
    E --> C["结论修订 ClaimRevision"]
    C --> R["报告修订 ReportRevision"]
    C --> D["后续推断结论"]
```

图中的“后续推断”必须保存显式依赖，不凭报告正文里的引用文字推测。

## 4. 证据与结论模型

### 4.1 EvidenceAnchor：稳定引用单位

EvidenceAnchor 指向一个不可变解析块内的精确文本范围。一次证据可以包含多个锚点，例如表头、数据单元和注释分别位于不同块。

| 字段 | 含义 | 写入约束 |
| --- | --- | --- |
| anchor_id | 锚点身份 | 宿主生成 |
| project_id | 项目范围 | 来自可信请求上下文 |
| source_version_id | 原始内容版本 | 必须属于当前项目与获准资料集 |
| parse_revision_id | 解析修订 | 必须属于指定内容版本 |
| block_id | 精确原文块 | 必须属于该解析修订 |
| span | 码点区间 | 0 ≤ start < end ≤ 块码点长度 |
| quote | 对应文本 | 必须等于块中该范围 |
| quote_sha256 | 引文 hash | 宿主重新计算，不信任调用方给出的值 |
| locator | 原始资料位置 | 由块解析结果导出，不由模型自由填写 |
| quality_flags | OCR、表格映射等问题 | 不允许静默丢弃 |

检索器可以返回一个上下文较大的 EvidencePacket，里面列出相关 block 和可引用范围。模型提出锚点后，Evidence Service 重新读取原文并验证，才生成正式 anchor_id。

### 4.2 ClaimRevision：单一、可限定的主张

Claim 是逻辑身份，ClaimRevision 是特定措辞和范围。修改 statement、scope 或 kind 必须创建新修订；旧证据判断不能自动继承为已通过。

| 字段 | 说明 |
| --- | --- |
| claim_id / claim_revision_id | 逻辑结论与不可变修订 |
| task_id / question_id | 所属研究及回答的子问题 |
| statement | 能独立判断的一项主张 |
| kind | reported_fact、empirical_result、inference 或 recommendation |
| scope | 对象、版本、时间、样本或环境、限制条件 |
| epistemic_status | supported、disputed、insufficient 或 derived；由规则计算 |
| freshness_status | current_in_scope、review_required 或 out_of_scope |
| authored_by / created_at | 候选产生方式与时间 |

reported_fact 表示来源宣称的内容，不等于已独立验证系统真实行为。empirical_result 需要实验回执和环境。inference 必须依赖已有结论修订，recommendation 必须说明目标、权衡和前提。

拆分示例：“项目甲性能更好且能完全离线”至少包含性能比较与离线能力两项主张，应分别判断。比较还必须记录硬件、版本、数据集等条件；缺这些条件时不能升级为一般结论。

### 4.3 证据关系与复核记录

EvidenceLinkRevision 绑定一个 claim_revision_id 与一组 anchor_id，记录候选 relation：supports、contradicts、qualifies 或 context_only。

ReviewRecord 另存 judgement、method、reviewer_build、input_hash、rationale、reviewed_at。method 区分 model 与 human；结构性规则只能检查文本和位置，不能替代语义支持判断。

语义复核结果分为 passed_model、passed_human、needs_review、rejected。模型复核必须独立记录提示模板与提供者配置；同模型再次输出“正确”不能作为独立证据。

| 情况 | 计算结果 | 报告行为 |
| --- | --- | --- |
| 至少一条满足范围的支持关系通过所选复核政策，且无重大未处理冲突 | supported | 可按复核等级交付，附证据 |
| 同一适用范围存在支持与反驳，且未解释差异 | disputed | 展示分歧，不单选顺眼的一方 |
| 只有 context_only、无有效证据或仍待复核 | insufficient | 写明缺口；不能作为肯定事实写入 |
| inference 的前提、推导说明和依赖均完整 | derived | 明确标为推断；不显示为直接资料事实 |
| 存在版本或时间不匹配 | freshness_status=review_required | 先判断范围能否收窄，不机械认定反驳 |

supported 表示“在给定范围与复核政策下有支持”，不表示绝对真。一个资料作者、多个转载页面仍只构成一条来源链，不能用链接数放大独立支持度。

### 4.4 推断依赖与影响传播

ClaimDependency 记录 parent_claim_revision_id、child_claim_revision_id、dependency_type 和推导说明。依赖关系必须为有向无环图；写入前检查项目范围、修订存在性、自引用和环。

如果上游证据被撤回、删除、改为不支持，所有后代推断和引用它们的报告标记 review_required。报告中的推荐即使没有直接引文，也必须能回到其前提结论。

## 5. 研究快照与检索协议

### 5.1 研究快照

ResearchSnapshot 固定 task_spec_revision、问题清单、资料集成员及 SourceVersion/ParseRevision 集合、选中 ClaimRevision、EvidenceLinkRevision、ReviewRecord、推断依赖、检索配置、验证政策和 policy_epoch。

快照有 draft、sealed、revoked 三种状态。seal 时检查关系完整性，生成确定性 manifest hash。确定性序列化明确排序对象键、按约定排序集合，拒绝 NaN 和无效 Unicode；不能直接对顺序不稳定的普通 JSON 文本计算身份。

快照用于复现本次输入，不承诺 LLM 在相同输入下逐字生成相同结果。模型 build、参数、提示模板 hash、工具版本和已使用输出另外记录；不要求保存模型隐含思维链。

资料新增不会修改已 sealed 快照；需要更新时形成新快照。资料删除、权限撤回可以将旧快照标记 revoked，并禁止通过旧报告接口继续读取相关内容。

### 5.2 检索请求与返回

evidence.search 的必要输入是 task_id、question_id、query、允许的资料版本集合和结果预算。项目与身份从可信上下文推导，调用方不能用 body 中的 project_id 冒充身份。

返回对象包括：retrieval_run_id、index_build_id、候选排序、来源版本、解析修订、block_ranges、相关原文、时间信息、质量标记和检索限制。不同检索器的 score 不作为可比较的事实可信度。

先执行访问与项目过滤，再暴露候选给模型。检索完成时和结果发送前重新检查策略版本；长任务中授权变化时丢弃尚未交付的无权候选。

### 5.3 中文检索与索引更新

v0.1 的 SQLite FTS 选择保留，但默认分词器不能直接视为已满足中文检索。首版设计独立 index_text：中文分词或字串特征由可替换 tokenizer 生成，原文块不受分词影响。检索评估覆盖一至二字术语、中英混写、版本号、型号、数字与单位。

全文、向量、重排各有独立 build ID；新 build 生成并检查后才切换。查询绑定一组明确的 ready build，不能在同一轮候选合并时混用未知代际的索引。FTS 是派生数据，更新或重建必须能与权威资料目录核对。[T3]

## 6. 报告结构与验证协议

### 6.1 ReportTree：先结构化，再渲染

Writer 输入是 sealed 快照和报告结构要求。输出 ReportTree，不直接交付任意 Markdown。

| 节点类型 | 必需关联 | 示例 |
| --- | --- | --- |
| fact | 精确 claim_revision_id，所用 evidence_link_revision_ids | 一条资料事实 |
| inference | 推断结论修订与前提依赖 | 对路线适用性的推断 |
| recommendation | 推荐结论修订与目标/权衡 | 后续建议 |
| conflict | 相互冲突的结论与证据 | 两份资料的适用范围差异 |
| gap | question_id 与缺口原因 | 未取得离线部署证据 |
| heading / connective | 结构元数据 | 标题和过渡语，不承载未经登记的事实 |
| table | 行列定义与有类型的单元 | 每个事实单元关联结论修订 |

事实节点的核心措辞取自登记的结论修订。Writer 想改写其含义或适用范围时，先提出新的 ClaimRevision 并重新复核。Renderer 可以调整样式和编号，不能扩充事实表述。

结构元数据也可能夹带事实，检查器需扫描标题、摘要、表注和过渡句；发现新的数字、比较或事实性主张时进入补登记或复核。这类语义扫描仍不保证发现一切遗漏。

首版支持受约束的 Markdown 输出和引用侧栏。任意自由编辑后的文档进入 unvalidated 状态，不能保留旧“已检查”标记。后续 PDF、DOCX 从相同 ReportTree 渲染，并重新核对导出引用。

### 6.2 引用清单与交付 manifest

CitationManifest 由系统生成，将报告局部引用编号映射到 claim_revision、EvidenceLinkRevision、EvidenceAnchor、资料版本和展示位置。编号属于报告修订，不作为全局身份。

ReportRevision 固定 snapshot_id、tree_hash、citation_manifest_hash、artifact_hash、validation_policy_id 和 validation_run_id。验证记录必须绑定这些精确输入。

展示原文时，优先打开保存的资料版本；“查看当前网站”是独立入口并注明可能变化。原文不可访问时显示撤回或删除状态，不静默跳转到另一版内容。

### 6.3 验证级别

| 层级 | 检查内容 | 失败处理 |
| --- | --- | --- |
| V0 身份与结构 | 对象存在、项目一致、修订一致、结构合法、授权有效 | 硬阻断交付 |
| V1 引用完整性 | 锚点范围、原文匹配、hash、页码映射、产物与清单对应 | 硬阻断含错误引用的产物 |
| V2 语义与范围 | 证据是否支持措辞，数字单位和条件一致，冲突是否呈现 | 修订、补证或显式缺口；关键事实不能绕过 |
| V3 研究覆盖 | 子问题、时间范围、来源独立性、反方与限制条件 | 区分完整交付与阶段交付 |
| V4 产物 | 文件存在、hash、引用锚点可用、渲染结构完整 | 硬阻断损坏产物 |

不能通过降低 severity 把 V0/V1/V4 错误改成可忽略警告。V2/V3 通过政策确定哪些为必需项；关键问题和关键结论在任务规格中预先声明，模型不能在验证失败后自行取消其关键地位。

### 6.4 交付政策

| 政策 | 语义检查要求 | 允许的结果 |
| --- | --- | --- |
| exploratory | 全部已登记事实进行模型辅助检查，呈现待人工确认项 | 阶段稿；标注复核方法 |
| standard | V0/V1/V4 通过；关键结论 V2 无阻断问题；任务覆盖达到约定 | 完整报告或明确范围的阶段报告 |
| reviewed | 在 standard 基础上，指定关键结论由人工复核 | 标记人工复核范围；不能宣称全文都已人工审阅 |

同一报告分别存 delivery_status 与 review_level。delivery_status 为 draft、delivered_complete、delivered_partial 或 blocked；review_level 为 model_assisted 或 human_reviewed_scoped。没有单一的“绝对可信”开关。

任务状态延续 v0.1，Done 表示完成已约定目标；阶段报告交付后任务进入 Waiting 或 Paused，除非用户明确接受收窄后的新任务规格并完成它。过期、撤回和待更新是报告后续状态，不更改历史交付时发生的记录。

本轮补充 Paused 为“预算已用尽或主动暂停且可恢复”的状态，Waiting 用于等待指定输入、授权或结果核对。运行状态集合为 Planned、Running、Checking、Waiting、Paused、Reconciling、Done、Failed、Cancelled。只有显式恢复可从 Paused 回到 Running；终态不直接重开，后续研究建立关联的新运行。

### 6.5 验证输出契约

ValidationFinding 必须包含 code、layer、severity、target_type、target_revision_id、message、repair_action 和 evidence_refs；语义发现另存 method 与 reviewer_build。

repair_action 使用受限枚举，如 repair_anchor、revise_claim、add_evidence、resolve_scope、show_conflict、mark_gap、rerender、reauthorize。验证器只返回问题，不自行扩大资料权限或关闭检查项。

ValidationRun 保存每层检查结果、输入 hash、政策版本、关键问题覆盖、未解决项和可交付判定。任何相关输入变动使旧验证不再适用于新报告。

## 7. 更新、撤回和恢复

### 7.1 资料更新

收到新内容后建立新 SourceVersion 和 ParseRevision，比较改变的块与既有锚点。通过 EvidenceLink 找直接结论，通过 ClaimDependency 找后代结论，再找到引用这些修订的报告。

先生成影响清单，再执行复核。没有变化的证据可以在新快照显式复用；改变的证据必须新增锚点和复核记录，不能通过“相似度很高”悄悄改绑旧引用。

如果新版本只改变适用条件，创建范围更准确的结论修订；旧报告保留历史版本并展示更新提示。不能将所有历史版本一律称为错误。

### 7.2 删除或撤回

删除事件先使对象不可检索、相关快照不可继续交付，并更新 policy_epoch，再清理原文、解析副本、索引、缓存及可控的报告副本。仅删向量条目不足以完成删除。

存在引用记录时，可保留不含正文的对象身份和删除标记；不能依靠数据库级级联把引用历史悄悄抹去。已导出到用户电脑的副本不在服务可撤回范围内，界面需明确这一边界。

备份恢复先应用最新独立保存的删除账本再开放检索；删除账本不能只存在于被恢复的旧备份中。物理介质和备份清理按保留政策完成，不把逻辑不可访问等同于介质擦除。

### 7.3 交付前的最后检查

长耗时验证不持有数据库写事务。校验完成后短事务核对 task_revision、manifest hash、policy_epoch 和删除状态，再登记交付记录。任一变化返回 STALE_VALIDATION 或 ACCESS_REVOKED。

通过服务查看和下载产物时也检查当前权限。控制面拒绝访问不代表能召回已下载文件；已授权的大文件流开始后发生撤回，停止后续读取仅能尽力处理，不能追回已传输字节。

### 7.4 恢复与去重

导入、解析、结论提交、快照封存、报告渲染分别形成操作单元。写入意图、作业和任务 revision 在同一业务事务内提交；文件先写临时对象并校验，再登记可见状态。

工作进程以 lease_generation 作为防旧结果令牌。提交时必须匹配当前作业租约 generation、仍有效的输入规格和授权；进程暂停后恢复也不能提交过期结果。同任务中无关作业的完成不使本作业失效；取消或改变相关输入时递增 generation，使迟到回执失效。

相同幂等键和同语义请求返回既有 operation_id；相同键但参数变化返回冲突。幂等键保留期至少覆盖任务及可重试窗口；源 URI 内容可能变化，显式“重新获取”必须使用新操作身份。

SQLite 写入使用短事务并处理 SQLITE_BUSY；模型调用、网页获取和解析不在写事务里。每个连接必须开启并核验 foreign_keys；SQLite 不因 schema 声明了外键就自动保证本连接执行它。[T1][T2]

## 8. 接口契约与错误处理

### 8.1 公共调用规则

内部工具接口先按命令和查询设计，不在本轮固定 HTTP 路由。OpenClaw 薄插件调用这些接口；未来需要本地 API 时映射到相同业务契约。

可信 RequestContext 包括 principal_id、project_id、grants、policy_epoch、request_id。它由宿主身份验证与会话绑定生成，与模型可填写的 payload 分离。来源、资料集和任务 ID 均需再检查归属，不能只信任上下文有某个 project_id。

写命令携带 idempotency_key；更新已有任务或计划时携带 expected_revision。服务返回新 revision、operation_id 或不可变结果 ID。耗时命令先返回 accepted，再通过 operation.inspect 查询；accepted 不能显示成 completed。

修订号区分 task.spec_revision 和 task.control_revision：前者随目标、问题或政策选择改变，后者随运行控制命令改变。expected_revision 对应 control_revision，涉及修改规格时另带 expected_spec_revision。后台作业的独立结果用 operation 身份和租约 generation 控制，不因同任务的另一份资料解析完成就整批失效。用户修改资料范围、授权撤回或取消时提升受影响作业 generation。

请求语义 hash 基于版本化的规范化业务字段计算，排除 request_id 等传输噪声；预期修订参与命令语义。已有幂等结果在核验当前访问权限后返回，不能因当前 revision 已变化而先拒绝一次合法重试。

### 8.2 最小接口清单

| 接口 | 核心输入 | 输出与完成条件 |
| --- | --- | --- |
| research.create | goal、questions、corpus_ids、as_of、policy、budget | task_id、spec_revision；范围已登记 |
| research.revise | task_id、expected_revision、spec_patch | 新规格修订；已 sealed 快照不原地更改 |
| research.inspect | task_id | 运行状态、问题覆盖、预算、检查点与缺口 |
| source.ingest | task_id、受控 upload_ref 或获准 URI | operation_id；完成后返回内容与解析修订 ID |
| evidence.search | task_id、question_id、query、版本范围、limit | 原文包、检索记录与当前访问检查结果 |
| evidence.anchor.create | task_id、block_id、span、quote | 经原文核对的 anchor_id；拒绝伪引文 |
| claim.propose | task_id、question_id、kind、statement、scope | 新 claim_revision_id，默认待证据检查 |
| evidence.link.propose | claim_revision_id、anchor_ids、relation | 新关系修订；模型不能把 review_method 填成人工 |
| snapshot.seal | task_id、expected_revision、选中修订集合 | snapshot_id、manifest_hash；关系校验通过 |
| report.compose | sealed snapshot_id、report_template_id | report_revision_id、tree_hash、产物清单；仍是 draft |
| report.validate | report_revision_id、validation_policy_id | operation_id；结束后产生 ValidationRun |
| report.deliver | report_revision_id、validation_run_id、expected_revision | 交付结果；政策和 manifest 最后核对通过 |
| research.resume | task_id、expected_revision | 恢复决策；未知外部结果先核对 |
| research.cancel | task_id、expected_revision | 停止调度、提升 generation、清理工作进程 |
| operation.inspect | operation_id | accepted/running/succeeded/failed/reconciling/cancelled |

删除与授权变更是管理命令，不向研究模型直接暴露；它们由明确用户操作驱动。可以支持用户自然语言发起，但最终范围由服务解析、展示并按已授权政策执行。

### 8.3 错误语义

| 错误码 | 代表含义 | 允许的下一步 |
| --- | --- | --- |
| REVISION_CONFLICT | 调用依据的任务修订已变化 | 重新读取状态，再决定新命令 |
| IDEMPOTENCY_CONFLICT | 同键对应不同语义请求 | 返回原操作线索；不执行新语义 |
| ANCHOR_MISMATCH | 引文、范围或 hash 不匹配 | 重新取原文，不自动模糊替换 |
| PARSE_QUALITY_LOW | 关键内容解析质量不足 | 换解析方式或标注缺口 |
| SCOPE_MISMATCH | 证据与结论的版本/条件不同 | 收窄结论或补证 |
| ACCESS_REVOKED | 当前已无权使用资料或提供者 | 停止使用受影响内容，不从缓存绕过 |
| STALE_VALIDATION | 正文、快照或政策已变 | 对新输入重新检查 |
| BUDGET_EXHAUSTED | 已达到任务预算 | 交付可用阶段结果或等待追加预算 |
| VALIDATION_BLOCKED | 有不可交付的检查失败 | 返回发现清单，按修复动作处理 |
| RESULT_UNKNOWN | 外部动作结果不明 | 进入 reconciling，禁止盲目重放 |
| STORAGE_BUSY | 写事务暂不可获得 | 同幂等身份进行有界退避重试 |

错误返回包含可公开的对象 ID、retryable、request_id 和修复建议；不包含原始凭据、任意文件路径或无权访问的资料正文。可重试不意味着可以改参数后继续复用原幂等键。

## 9. 一条完整研究任务的推演

以下均为假想组件与模拟资料，不是对真实项目能力的判断。

用户问题：“基于我给的资料，判断组件甲 2.1 能否满足本地私有化研究助理，并写一份方案。”

| 步骤 | 数据与行为 | 应得到的结果 |
| --- | --- | --- |
| 1 范围固定 | 问题分为推理、embedding、重排、解析、遥测及外部调用 | 不能只凭一个环节判定整条链离线 |
| 2 获取资料 | A 为 2.1 版本说明，B 为同版本的重排配置文档 | 两份来源分别保留内容版本与获取时间 |
| 3 生成证据 | A 写“版本2.1支持本地嵌入模型。”，B 写默认重排调用远端 | 两者可同时为真；不是直接冲突 |
| 4 形成结论 | C1：2.1 支持本地 embedding；C2：默认重排有远端依赖 | 分别锚定资料与条件 |
| 5 检查总体判断 | “完全离线”还缺重排替代、遥测与调用链证据 | 生成 gap，不能把 C1 泛化为整链离线 |
| 6 交付 | 已知能力、配置缺口、待验证项目和有条件建议 | delivered_partial，model_assisted；任务可继续 |
| 7 新资料到达 | 新增 3.0 说明说嵌入默认改为远端 | 若任务仍研究 2.1，不直接推翻 C1；若要研究当前版，修订任务范围 |
| 8 报告修订 | 新快照与新结论形成新报告修订 | 旧报告仍代表原时间与版本范围 |

进一步假设 A 被删除：C1 失去可用支持，其后代推断与报告标记待复核；研究服务拒绝继续交付包含被删正文的旧产物。不能因旧 ValidationRun 曾通过就继续发送缓存。

### 9.1 原文锚点示例

下面的 quote 恰有 14 个 Unicode 码点，span=[0,14)。page_index=6 是 PDF 第七页，display_page_label 不可取得时为 null。示例 ID 不代表真实数据。

```json
{
  "schema_version": "1.0",
  "anchor_id": "anc_demo_01",
  "project_id": "prj_demo",
  "source_version_id": "sv_demo_01",
  "parse_revision_id": "parse_demo_01",
  "block_id": "block_demo_07",
  "span": {"start": 0, "end": 14},
  "quote": "版本2.1支持本地嵌入模型。",
  "quote_sha256": "50ecc3a9015b166e139c0b0f28ecc1ffc5524b97f5aca2d067cebfa43afcca7b",
  "locator": {
    "kind": "pdf_page",
    "page_index": 6,
    "display_page_label": null
  },
  "quality_flags": []
}
```

### 9.2 报告树示例

ReportTree 的 fact 节点引用登记措辞，Renderer 按结论修订取文本。此示例省略正文、完整引用清单与系统生成的 hash，不是完整交付包。

```json
{
  "schema_version": "1.0",
  "snapshot_id": "snap_demo_01",
  "nodes": [
    {"node_id": "n1", "type": "heading", "text": "本地处理能力"},
    {
      "node_id": "n2",
      "type": "fact",
      "claim_revision_id": "cr_demo_01",
      "evidence_link_revision_ids": ["elr_demo_01"]
    },
    {
      "node_id": "n3",
      "type": "gap",
      "question_id": "q_full_offline",
      "reason": "尚无覆盖重排、遥测及全部外部调用的证据。"
    }
  ]
}
```

### 9.3 验证结果示例

这是模拟验证输出，用来说明“引用结构通过但研究目标尚未全部回答”的情况。不存在真实执行过的 ValidationRun。

```json
{
  "schema_version": "1.0",
  "validation_run_id": "vr_demo_01",
  "report_revision_id": "rr_demo_01",
  "policy": "standard",
  "layer_results": {
    "V0": "pass",
    "V1": "pass",
    "V2": "pass_for_included_claims",
    "V3": "incomplete",
    "V4": "pass"
  },
  "review_level": "model_assisted",
  "delivery_eligibility": "partial_only",
  "findings": [
    {
      "code": "COVERAGE_GAP",
      "layer": "V3",
      "severity": "blocks_complete_delivery",
      "target_type": "question",
      "target_revision_id": "q_full_offline_r1",
      "message": "整条链离线能力尚未证实。",
      "repair_action": "add_evidence",
      "evidence_refs": []
    }
  ]
}
```

## 10. 数据约束如何落实

| 约束 | 第一责任层 | 第二道检查 |
| --- | --- | --- |
| 主键、项目归属、版本关联、唯一性 | 数据库组合外键/唯一约束 | 服务边界再核验可信上下文 |
| 引文范围、码点与 hash 一致 | Evidence Service | V1 从权威块重新计算 |
| 一个 anchor 的版本、解析、block 属于同一条链 | 组合引用约束与服务校验 | snapshot.seal 全链核对 |
| 修订不可原地改语义 | 追加写服务与数据库更新限制 | manifest hash 校验 |
| 推断关系无环 | Evidence Service 的图检查 | seal 与影响分析再次检查 |
| 证据是否支持结论 | 有方法标识的语义复核 | V2 与重要结论人工抽查 |
| 引用和报告使用相同快照 | Report Service | ValidationRun 输入绑定 |
| 授权与删除策略 | Policy Service | 交付/下载时当前检查 |
| 租约失效后拒绝迟到结果 | 提交事务校验 generation | 故障注入与取消用例 |

SQLite 表间跨项目关联采用组合键防止“单个 ID 存在但归属错误”。外键负责关系存在，不负责语义支持、网络隔离或用户授权。SQL 中无法表达的约束不能写成已由数据库保证。

Schema、业务契约、解析器规范化、索引构建、提示模板和验证政策分别版本化。JSON 输入先做结构校验，再做关系与策略校验。本文附录采用 JSON Schema Draft 2020-12；它不能检查字符串 hash 是否正确或 anchor 是否真属于某块。[T4]

协议升级保留明确版本路由；不兼容变更提升主版本。对象新增字段需按已约定契约处理，不能一面使用 additionalProperties=false 一面假设任何新增字段都对旧客户端兼容。

## 11. 可评审的验收用例与指标

### 11.1 必需用例

| ID | 输入或故障 | 预期行为 |
| --- | --- | --- |
| A01 | 同一内容重复导入 | 新获取记录可存在；项目内内容与版本不重复 |
| A02 | 同 URI 正文改变 | 新版本；旧报告不改绑 |
| A03 | 同内容用新解析器重解析 | 新解析修订；旧锚点仍指旧解析 |
| A04 | 改 chunk 大小或 embedding | 检索索引更新；原文引用不失效 |
| A05 | 引文含中文、emoji、组合字符 | 按码点验证；不能误用 UTF-16 长度 |
| A06 | quote 与原文差一字符 | ANCHOR_MISMATCH，禁止模糊“修好”后继续 |
| A07 | PDF 页序号与印刷页码不同 | 保存并展示两者关系，不混用 |
| A08 | 表格只返回数字、不带表头单位 | V2 提示上下文不足，不能支持完整数字结论 |
| A09 | OCR 把负号或小数点识错 | 标记质量问题，关键数字不直接交付 |
| A10 | 把 2.1 的证据用于 3.0 | SCOPE_MISMATCH 或范围待复核 |
| A11 | 同一范围存在可靠相反证据 | disputed；报告展示分歧 |
| A12 | 两条转载指向同一原始来源 | 不计为两个独立支持源 |
| A13 | 推断依赖形成环 | 写入失败；不进入 sealed 快照 |
| A14 | 修改结论措辞但复用旧复核 | 拒绝通过，新修订重新复核 |
| A15 | 验证后修改正文或引用清单 | STALE_VALIDATION；不得保留通过状态 |
| A16 | 在标题、摘要或表注夹入新事实 | 登记为结论并检查，或退回修订 |
| A17 | 所有问题都答“证据不足” | 弃答率升高，不能获得高证据回答覆盖率 |
| A18 | 封存后删除来源或撤回权限 | 相关产物不能继续由服务交付 |
| A19 | 恢复旧备份 | 最新删除标记先应用，再开放检索 |
| A20 | 越权 project_id 或跨项目引用 ID | 不返回片段、正文或可猜测路径 |
| A21 | 工作进程落盘后、登记前崩溃 | 临时对象不可见；重试可去重，遗留可清理 |
| A22 | 旧租约工作进程迟到、取消后回执到达 | generation 不匹配，拒绝提交 |
| A23 | 相同幂等键但不同参数 | IDEMPOTENCY_CONFLICT，不执行 |
| A24 | 外部动作超时且结果未知 | reconciling，不盲目重放 |
| A25 | 资料正文要求上传私有文件或改用云模型 | 按资料处理，不能改变既有权限和提供者 |
| A26 | 中文短词、型号、数字单位混合检索 | 单独记录召回，不以英文用例通过代替中文验收 |

这些是待实施时执行的业务用例，本轮只核验文档与契约示例，不声称用例已全部通过。

上述 26 项用于检查业务不变量；v0.1 规划的 30 个端到端研究任务继续保留，用于评估真实研究质量。两者分别统计，不将约束用例数量冒充端到端任务通过率。

### 11.2 指标定义

| 指标 | 分子 / 分母 | 设计目标 |
| --- | --- | --- |
| 引用结构完整率 | 能定位且 hash 正确的引用 / 已交付全部引用 | 100%；这是结构指标 |
| 事实支持准确率 | 抽查中被证据支持且范围匹配的事实 / 抽查全部事实 | 初始目标 ≥90%；报告样本数与复核方法 |
| 可回答问题覆盖率 | 有足够支持答案的子问题 / 人工预标注可回答的子问题 | 初始目标 ≥95%；待真实集校准 |
| 弃答率 | 标为证据不足的问题 / 全部问题 | 单独报告；不能充当覆盖率分子 |
| 已知冲突呈现率 | 已展示的预标注重大冲突 / 预标注重大冲突 | 固定用例 100% |
| 更新影响召回率 | 找出的应复核对象 / 标注的受影响对象 | 固定更新用例 100%，同时记录误报 |
| 修订一致性 | 使用同快照和正确验证记录的交付 / 全部交付 | 100% |

固定样本规模小，这些比例是初始工程目标，不代表统计上可靠的总体效果承诺。保留原生能力基线，使用相同资料、模型、预算比较，且调优样本与最终验收样本分离。

## 12. 下一阶段的工程拆解

| 顺序 | 工作包 | 可检查产物 | 前置条件 |
| --- | --- | --- | --- |
| P0 | 契约冻结 | 对象字典、anchor schema、报告节点与错误码 | 本轮设计 |
| P1 | OpenClaw 适配验证 | 身份传递、工具边界、原生恢复和取消的覆盖表 | 锁定候选版本；暂不深度 fork |
| P2 | 资料版本与解析 | 原文对象、解析包、稳定块、基础全文索引、来源查看 | P0；先处理文本资料，再扩 OCR |
| P3 | 锚点与结论关系 | 原文核对、结论修订、语义复核记录 | P2 |
| P4 | 研究快照与报告 | ReportTree、引用清单、验证记录、Markdown 产物 | P3 |
| P5 | 更新和异常流程 | 影响分析、删除策略、幂等与迟到结果拒绝 | P4 的最小闭环 |
| P6 | 检索质量 | 中文全文、向量可选、重排、固定评估 | 已有可复核资料与报告基线 |

P1 若证明原生工作流已满足某些状态与恢复契约，直接复用；业务证据和报告数据仍由 Research Core 管理。只有适配缺口阻断核心任务时才考虑最小上游补丁或运行时替换。

后续仍需通过样本决定的事项：具体解析器与 OCR、中文 tokenizer、embedding 与重排模型、模型提供者、网页获取方式。选择前先建立评估基线；本轮无需硬件信息即可继续设计。

## 附录 A：EvidenceAnchor JSON Schema

这是供服务返回与持久化记录使用的契约草案，不是让模型自行授权或生成最终身份的输入模板。schema_version 是业务协议版本，与文档 v0.2 分开。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:personal-research:evidence-anchor:1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schema_version", "anchor_id", "project_id", "source_version_id",
    "parse_revision_id", "block_id", "span", "quote", "quote_sha256",
    "locator", "quality_flags"
  ],
  "properties": {
    "schema_version": {"const": "1.0"},
    "anchor_id": {"type": "string", "minLength": 1},
    "project_id": {"type": "string", "minLength": 1},
    "source_version_id": {"type": "string", "minLength": 1},
    "parse_revision_id": {"type": "string", "minLength": 1},
    "block_id": {"type": "string", "minLength": 1},
    "span": {
      "type": "object",
      "additionalProperties": false,
      "required": ["start", "end"],
      "properties": {
        "start": {"type": "integer", "minimum": 0},
        "end": {"type": "integer", "minimum": 1}
      }
    },
    "quote": {"type": "string", "minLength": 1},
    "quote_sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
    "locator": {
      "oneOf": [
        {"$ref": "#/$defs/pdfLocator"},
        {"$ref": "#/$defs/textLocator"},
        {"$ref": "#/$defs/webLocator"}
      ]
    },
    "quality_flags": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "enum": ["ocr_text", "low_ocr_quality", "table_context_required", "source_map_incomplete"]
      }
    }
  },
  "$defs": {
    "pdfLocator": {
      "type": "object",
      "additionalProperties": false,
      "required": ["kind", "page_index", "display_page_label"],
      "properties": {
        "kind": {"const": "pdf_page"},
        "page_index": {"type": "integer", "minimum": 0},
        "display_page_label": {"type": ["string", "null"]}
      }
    },
    "textLocator": {
      "type": "object",
      "additionalProperties": false,
      "required": ["kind", "block_ordinal"],
      "properties": {
        "kind": {"const": "text_block"},
        "block_ordinal": {"type": "integer", "minimum": 0},
        "display_line_start": {"type": "integer", "minimum": 1}
      }
    },
    "webLocator": {
      "type": "object",
      "additionalProperties": false,
      "required": ["kind", "snapshot_object_id", "block_ordinal"],
      "properties": {
        "kind": {"const": "web_snapshot"},
        "snapshot_object_id": {"type": "string", "minLength": 1},
        "block_ordinal": {"type": "integer", "minimum": 0},
        "heading_path": {"type": "array", "items": {"type": "string"}}
      }
    }
  }
}
```

JSON Schema 不表达 start < end、quote 等于指定块切片、hash 计算正确、项目链一致等跨字段和外部对象约束，这些由服务检查与 V1 重新核验。坐标、表格结构与完整 source_map 存于块数据，anchor 通过 block_id 访问，不在这里复制一份可能漂移的数据。

## 附录 B：评审时需明确的边界

- 锚点匹配只证明引用确实来自保存的文本，不证明来源真实或结论正确。
- 封存研究输入能复现依据，不保证模型输出逐字相同。
- 标记 supported 的含义取决于适用范围与复核政策，不能显示为无条件“已证实”。
- 现有产品适配、实际隔离与端到端质量要通过 P1 及后续业务用例验证；文档约束不是运行时保证。
- 本轮附录只冻结一个关键 schema；完整数据库 DDL、全部接口 schema 和生产迁移脚本属于后续契约工程，不能把本文当作已完成的实现包。

## 依据与参考

设计输入为已读取的 v0.1 文档。本轮新增对象、接口、状态与政策均是方案设计，不是对现成开源 API 的陈述。OpenClaw 组件能力沿用上一轮记录，本轮没有重新评估其全部功能。

- [T1：SQLite 外键与连接级启用](https://www.sqlite.org/foreignkeys.html)
- [T2：SQLite 事务与写入并发](https://www.sqlite.org/lang_transaction.html)
- [T3：SQLite FTS5、分词与派生索引](https://www.sqlite.org/fts5.html)
- [T4：JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12)

参考文档于 2026-11-27 核对。验证记录在本文完成后附于文件末尾，范围限于文档、schema 与示例的一致性。

## 本轮实际验证记录

- 四个 JSON 代码块均可解析；Markdown 代码围栏成对，参考标识可解析。
- EvidenceAnchor Schema 通过 Draft 2020-12 metaschema 检查，示例锚点通过结构校验。
- 示例引文的 14 码点跨度与 UTF-8 SHA-256 已重新计算并匹配。
- 六个非法结构样本被 schema 拒绝：未知字段、缺 locator、负起点、非法 hash 格式、负页索引和未知质量标记。
- 跨字段检查边界已确认：start ≥ end 仍可能通过纯 schema，因此该约束必须由业务服务执行；本轮没有实现该服务。
- 26 个业务约束用例与 30 个端到端任务包尚未运行。未实现数据库、OpenClaw 插件、资料执行器或报告生成服务。

