# 对象字典（P0 契约冻结）

来源：docs/design/research-assistant-architecture-v0.2.md（下称 v0.2）§3.1、§3.4、§4、§5.1、§6.2、§6.5、§7.4、§8.1，以及 §1 的设计决定 D01–D10。

**当前状态：契约冻结文档。** 本文登记对象的字段、写入口径与不变量。对应的 SQLite DDL、资料摄入与操作记录基础服务已有实现，见 [研究内核说明](../../research-core/README.md)；完整验证服务、证据逻辑的存储接线与端到端运行尚未完成。本文不因状态同步而改变已冻结的字段与语义。

## 写入口径图例

v0.2 §2 总原则：业务数据表只由 Research Core 的服务接口修改；工作进程返回结果包，宿主校验后登记；**模型输出视为候选输入**。本文"写入口径"列在此基础上细分；未特别标注的字段按总原则处理，v0.2 未规定模型/宿主细分时不虚构。

| 标记 | 含义 | 依据 |
| --- | --- | --- |
| 宿主/服务生成 | 由 Research Core 服务或宿主生成，模型不可指定 | §4.1（anchor_id 宿主生成）、§3.1（来源和版本 ID 均不可由模型指定） |
| 可信上下文 | 来自 RequestContext，不取自模型可填写的 payload | §8.1 |
| 模型候选 | 模型可提出，登记前由服务校验；服务可拒绝 | §2、§4.1（模型提出锚点后由服务验证才生成正式 anchor_id） |
| 服务计算 | 由服务按规则计算，不接受调用方给定值 | §4.2（epistemic_status 由规则计算）、§4.1（quote_sha256 宿主重新计算） |
| 系统生成 | 系统按已登记数据生成 | §6.2（CitationManifest 由系统生成）、§5.1（seal 生成 manifest hash） |

---

## 1. 来源与版本（v0.2 §3.1）

### 1.1 Project

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| project_id | 项目身份 | 宿主/服务生成 |
| policy_epoch | 当前策略纪元；删除、授权撤回等事件会更新 | Policy Service 维护（§2、§7.2）；请求上下文与快照只能引用 |
| created_at | 创建时间 | 宿主/服务生成 |

不变量：

- 跨项目引用必须显式复制或授权，不能借 ID 绕过边界（§3.1）。
- 首版在项目内按原始字节 hash 去重，不做跨项目内容对象共享；跨项目导入同一资料时建立新的项目对象身份（§3.2）。
- 外部 API 使用不透明 ID；内容 hash 不作为访问凭证，文件对象不能由可猜测路径直接获取（§3.2）。

### 1.2 Corpus

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| corpus_id | 资料集身份 | 宿主/服务生成 |
| project_id | 所属项目 | 可信上下文 |
| name | 资料集名称 | 经服务登记 |
| revision | 资料集成员版本号 | 服务维护 |

不变量：

- 资料集成员变化使 revision 增加（§3.1）。
- IndexBuild 绑定 corpus_revision；evidence.search 需要"允许的资料版本集合"作为输入（§5.2）。

### 1.3 Source

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| source_id | 来源身份 | 宿主/服务生成；不可由模型指定（§3.1 SourceVersion 行） |
| project_id | 所属项目 | 可信上下文 |
| origin_type | 来源类型（取值未在 v0.2 中枚举） | 获取/导入过程登记 |
| canonical_uri | 规范化 URI | 按 §3.1 归一化规则处理 |
| publisher | 发布者 | 获取/导入过程登记 |
| upstream_source_id | 上游来源（转载关系） | 允许未知 |

不变量：

- URI 是身份线索，不是内容版本；转载关系可未知（§3.1）。
- 来源归一化只做经过验证的重定向和已知追踪参数处理，不擅自移除可能改变内容的 query 参数（§3.1）。
- 相同内容的转载可以共享去重线索，但不据此断定来源独立；source lineage 需要单独记录（§3.1、A12）。

### 1.4 Acquisition

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| acquisition_id | 获取回执身份 | 宿主/服务生成 |
| source_id | 所属来源 | 服务校验归属 |
| observed_at | 实际获取时间 | 服务记录 |
| effective_uri | 实际生效 URI | 获取过程记录 |
| response_metadata | 响应元数据 | 获取过程记录 |
| source_version_id | 本次获取对应的内容版本 | 服务按内容关联（D02：获取记录与内容版本分开） |

不变量：

- 每次实际获取保留独立回执（§3.1、D02）；同内容多次获取保留时间记录，而不重复产生内容版本（D02、A01）。
- 发布时间未知则为空；没有发布时间不等于获取日就是发布时间。资料描述的事件时间、文档发布时间、实际获取时间分别记录（§3.1）。
- 源 URI 内容可能变化，显式"重新获取"必须使用新操作身份（§7.4）。

### 1.5 ContentObject

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| object_id | 内容对象身份（不透明 ID） | 宿主/服务生成；对象地址只由宿主解析（§3.1） |
| project_id | 所属项目 | 可信上下文 |
| sha256 | 原始字节 hash | 服务计算 |
| byte_length | 字节长度 | 服务计算 |
| media_type | 媒体类型 | 获取/导入过程登记 |
| object_state | 对象可见性状态（临时写入、登记可见等；取值未在 v0.2 中枚举） | 服务维护 |

不变量：

- 内容按原始字节计算 hash；对象地址只由宿主解析（§3.1）。
- 文件先写临时对象并校验，再登记可见状态；临时对象不可见（§7.4、A21）。
- 删除时清理原文与解析副本；当前访问策略和删除标记优先于历史快照（§7.2、D09）。

### 1.6 SourceVersion

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| source_version_id | 内容版本身份 | 宿主/服务生成；不可由模型指定（§3.1） |
| source_id | 所属来源 | 服务校验归属 |
| object_id | 指向内容对象 | 组合键关联（§10：组合外键防止"单个 ID 存在但归属错误"） |
| version_label | 版本标签 | 经服务登记 |
| first_observed_at | 首次观察时间 | 服务记录 |

不变量：

- 同来源同内容对象复用版本；来源和版本 ID 均不可由模型指定（§3.1）。
- 收到新内容后建立新 SourceVersion 和 ParseRevision（§7.1）；同 URI 正文改变产生新版本，旧报告不改绑（A02）。

### 1.7 ParseRevision

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| parse_revision_id | 解析修订身份 | 宿主/服务生成 |
| source_version_id | 被解析的内容版本 | 服务校验 |
| parser_build | 解析器构建标识 | Parse Worker 结果包，宿主校验后登记（§2） |
| normalizer_version | 规范化器版本 | 同上 |
| config_hash | 解析配置 hash | 同上 |
| quality | 解析质量 | 解析质量报告；关键内容质量不足时返回 PARSE_QUALITY_LOW（§8.3） |

不变量：

- 同一原始内容用不同解析器处理，产生独立解析修订（§3.1、A03）。
- 规范化文本约定：Unicode NFC、统一换行为 LF；不折叠内部空格，不改变数字、单位、标点或大小写。原始文件与转换映射同时保留（§3.3）。
- Parse Worker 不登记最终结论，不访问任意目录（§2）。
- 修正解析产生新解析修订，不改写旧块（§3.1 DocumentBlock 行）。

### 1.8 DocumentBlock

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| block_id | 块身份 | 宿主/服务生成 |
| parse_revision_id | 所属解析修订 | 服务校验 |
| ordinal | 块序号（0 起） | 解析输出 |
| block_type | 块类型：段落、标题、列表项、表格单元、图片说明等稳定块（§3.3） | 解析输出 |
| text | 规范化文本（NFC、LF） | 解析输出 |
| text_sha256 | 块文本 hash | 服务计算 |
| locator | 原始资料位置：PDF 记录从 0 开始的 page_index，印刷页码另存 display_page_label；网页绑定保存的快照与块；Markdown 绑定文件版本，行号只作展示（§3.3） | 由块解析结果导出 |
| source_map | 与原文的映射；坐标以页面为单位，并记录旋转与坐标系（§3.3） | 解析输出 |

不变量：

- 已被引用后不原地改文本或定位；修正产生新解析修订（§3.1）。
- span 的 start/end 是规范化文本中 Unicode 码点的左闭右开区间；TypeScript 实现不得直接用 UTF-16 code unit 长度冒充码点长度（§3.3、A05）。
- 锚定不可变解析块，不锚定检索 chunk（D01）。
- 表格证据必须保留表名、行列标题、单位及相关单元位置（§3.3）。
- OCR 引文需展示为 OCR 文本，并记录相关页图；数字或公式不确定时进入复核（§3.3）。

### 1.9 IndexBuild

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| index_build_id | 索引构建身份 | 宿主/服务生成 |
| corpus_revision | 对应资料集版本 | 服务记录 |
| parser_set | 解析器集合 | 服务记录 |
| chunker_build | 分块构建标识 | 服务记录 |
| tokenizer_build | 分词构建标识 | 服务记录 |
| embedding_build | 嵌入构建标识 | 服务记录 |
| status | 构建状态（含 ready；其余取值未在 v0.2 中枚举） | 服务维护 |

不变量：

- ready 前不切换；索引失效不删除原始引用（§3.1）。
- 全文、向量、重排各有独立 build ID；新 build 生成并检查后才切换。查询绑定一组明确的 ready build，不能在同一轮候选合并时混用未知代际的索引（§5.3）。
- FTS 是派生数据，更新或重建必须能与权威资料目录核对（§5.3）。

### 1.10 RetrievalChunk

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| chunk_id | 检索块身份 | 宿主/服务生成 |
| index_build_id | 所属索引构建 | 服务校验 |
| block_ranges | 覆盖的解析块范围（可拼接相邻块，但保留每一段对应的 block_id 与范围，§3.3） | 派生 |
| index_text | 检索用规范化文本；需要更宽松的检索规范化时，只修改 index_text（§3.3） | 派生 |

不变量：

- 派生、可重建；不能成为报告唯一引用位置（§3.1）。
- chunk_id 仅用于检索诊断；证据定位通过 EvidenceAnchor（§1.1 对 v0.1 的修订）。
- Retrieval Service 不改变原文与已登记锚点（§2）。

---

## 2. 证据与结论（v0.2 §4）

### 2.1 EvidenceAnchor（§4.1）

指向一个不可变解析块内的精确文本范围。一次证据可以包含多个锚点，例如表头、数据单元和注释分别位于不同块。结构契约见 [contracts/schemas/evidence-anchor.schema.json](../../contracts/schemas/evidence-anchor.schema.json)，其边界说明见同目录 notes。

| 字段 | 含义 | 写入口径 |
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

不变量：

- 检索器可以返回上下文较大的 EvidencePacket，列出相关 block 和可引用范围；模型提出锚点后，Evidence Service 重新读取原文并验证，才生成正式 anchor_id（§4.1）。
- quote_sha256 按该文本 UTF-8 字节计算，不能在检查前自动 trim（§3.3）。
- quote 与原文差一字符即 ANCHOR_MISMATCH，禁止模糊"修好"后继续（A06）。
- 引用锚定不可变解析块（D01）；已被引用的块不原地改文本或定位（§3.1）。

### 2.2 ClaimRevision（§4.2）

Claim 是逻辑身份，ClaimRevision 是特定措辞和范围。

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| claim_id / claim_revision_id | 逻辑结论与不可变修订 | 宿主/服务生成 |
| task_id / question_id | 所属研究及回答的子问题 | 可信上下文与调用输入，服务校验归属 |
| statement | 能独立判断的一项主张 | 模型候选，服务登记 |
| kind | reported_fact、empirical_result、inference 或 recommendation | 候选提供；修改即创建新修订 |
| scope | 对象、版本、时间、样本或环境、限制条件 | 候选提供；修改即创建新修订 |
| epistemic_status | supported、disputed、insufficient 或 derived | 服务计算（由规则计算），不接受调用方给定 |
| freshness_status | current_in_scope、review_required 或 out_of_scope | 服务按规则计算 |
| authored_by / created_at | 候选产生方式与时间 | 服务记录 |

kind 语义（§4.2）：reported_fact 表示来源宣称的内容，不等于已独立验证系统真实行为；empirical_result 需要实验回执和环境；inference 必须依赖已有结论修订；recommendation 必须说明目标、权衡和前提。

不变量：

- 修改 statement、scope 或 kind 必须创建新修订；旧证据判断不能自动继承为已通过（§4.2、D03、A14）。
- 拆分要求："项目甲性能更好且能完全离线"至少包含性能比较与离线能力两项主张，应分别判断；比较必须记录硬件、版本、数据集等条件，缺这些条件时不能升级为一般结论（§4.2）。
- 新资料出现不等于旧资料错误；新版本标记待复核，不自动覆盖旧结论（D08、§7.1）。
- 只有 context_only、无有效证据或仍待复核的主张不能作为肯定事实写入报告（§4.3 表）。

### 2.3 EvidenceLinkRevision（§4.3）

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| 关系修订身份（如 `elr_*`，§9.2 示例） | 证据关系修订身份 | 宿主/服务生成 |
| claim_revision_id | 绑定的结论修订（一个） | 服务校验存在性与项目范围 |
| anchor_ids | 锚点集合（一组） | 模型候选，经原文核验 |
| relation | 候选关系：supports、contradicts、qualifies 或 context_only | 模型候选，服务登记 |
| review_method | 复核方式 | 模型不能填成人工（§8.2） |

不变量：

- 证据定位通过 EvidenceAnchor，不通过 chunk_id（§1.1 对 v0.1 的修订）。
- 证据判断与结论分别修订（D03）；旧证据判断不能自动继承为已通过。
- 存在版本或时间不匹配时 freshness_status=review_required：先判断范围能否收窄，不机械认定反驳（§4.3 表）。
- 一个资料作者、多个转载页面仍只构成一条来源链，不能用链接数放大独立支持度（§4.3、A12）。

### 2.4 ReviewRecord（§4.3）

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| judgement | 语义复核结果：passed_model、passed_human、needs_review、rejected | 由复核过程产生 |
| method | 复核方式：model 或 human | 服务校验；模型不能自报人工（§8.2） |
| reviewer_build | 复核方构建标识 | 复核过程记录 |
| input_hash | 复核输入 hash | 服务计算 |
| rationale | 复核理由 | 复核过程记录 |
| reviewed_at | 复核时间 | 服务记录 |

不变量：

- 模型复核必须独立记录提示模板与提供者配置；同模型再次输出"正确"不能作为独立证据（§4.3）。
- 结构性规则只能检查文本和位置，不能替代语义支持判断（§4.3）。
- 语义复核结果口径：supported 表示"在给定范围与复核政策下有支持"，不表示绝对真（§4.3）。
- 改变的证据必须新增锚点和复核记录，不能通过"相似度很高"悄悄改绑旧引用（§7.1）。

### 2.5 ClaimDependency（§4.4）

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| parent_claim_revision_id | 上游结论修订 | 服务校验存在性与项目范围 |
| child_claim_revision_id | 下游结论修订 | 同上 |
| dependency_type | 依赖类型（取值未在 v0.2 中枚举） | 候选提供，服务登记 |
| 推导说明 | 依赖的推导说明 | 模型候选，服务登记 |

不变量：

- 依赖关系必须为有向无环图；写入前检查项目范围、修订存在性、自引用和环（§4.4、A13）。
- "后续推断"必须保存显式依赖，不凭报告正文里的引用文字推测（§3.4）。
- 上游证据被撤回、删除、改为不支持时，所有后代推断和引用它们的报告标记 review_required（§4.4）。
- 报告中的推荐即使没有直接引文，也必须能回到其前提结论（§4.4）。

---

## 3. 研究快照（v0.2 §5.1）

### 3.1 ResearchSnapshot

固定内容：task_spec_revision、问题清单、资料集成员及 SourceVersion/ParseRevision 集合、选中 ClaimRevision、EvidenceLinkRevision、ReviewRecord、推断依赖、检索配置、验证政策和 policy_epoch。

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| snapshot_id | 快照身份 | 宿主/服务生成 |
| 状态 | draft、sealed、revoked | 服务维护 |
| manifest_hash | seal 时生成的确定性 hash | 系统生成 |

不变量：

- seal 时检查关系完整性，生成确定性 manifest hash；确定性序列化明确排序对象键、按约定排序集合，拒绝 NaN 和无效 Unicode；不能直接对顺序不稳定的普通 JSON 文本计算身份（§5.1）。
- 快照用于复现本次输入，不承诺 LLM 在相同输入下逐字生成相同结果；模型 build、参数、提示模板 hash、工具版本和已使用输出另外记录；不要求保存模型隐含思维链（§5.1）。
- 资料新增不会修改已 sealed 快照；需要更新时形成新快照（§5.1、D06）。
- 资料删除、权限撤回可以将旧快照标记 revoked，并禁止通过旧报告接口继续读取相关内容（§5.1、D09）。

---

## 4. 报告与引用（v0.2 §6.2）

ReportTree 节点类型见 [report-nodes.md](report-nodes.md)。

### 4.1 ReportRevision

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| report_revision_id（如 `rr_*`，§9.3 示例） | 报告修订身份 | 宿主/服务生成 |
| snapshot_id | 绑定的研究快照 | 服务校验为 sealed |
| tree_hash | 结构树 hash | 系统生成 |
| citation_manifest_hash | 引用清单 hash | 系统生成 |
| artifact_hash | 渲染产物 hash | 系统生成 |
| validation_policy_id | 验证政策 | 服务记录 |
| validation_run_id | 验证运行记录 | 服务记录 |

不变量：

- 验证记录必须绑定这些精确输入（§6.2、D06）。
- 报告先生成受约束的结构树，再渲染（D05）。
- 交付后的过期、撤回和待更新是报告后续状态，不更改历史交付时发生的记录（§6.4）。
- 任意自由编辑后的文档进入 unvalidated 状态，不能保留旧"已检查"标记（§6.1、A15）。

### 4.2 CitationManifest

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| 局部引用编号 | 报告内引用编号 | 系统生成 |
| 映射目标 | claim_revision、EvidenceLinkRevision、EvidenceAnchor、资料版本和展示位置 | 系统生成 |

不变量：

- CitationManifest 由系统生成（§6.2）。
- 编号属于报告修订，不作为全局身份（§6.2）。
- V1 检查产物与清单对应（§6.3）。
- 展示原文时，优先打开保存的资料版本；"查看当前网站"是独立入口并注明可能变化。原文不可访问时显示撤回或删除状态，不静默跳转到另一版内容（§6.2）。

---

## 5. 验证输出（v0.2 §6.5）

### 5.1 ValidationFinding

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| code | 发现编码 | 验证器产生 |
| layer | 验证层级 V0–V4 | 验证器产生 |
| severity | 严重程度（取值未在 v0.2 中枚举；§9.3 示例出现 blocks_complete_delivery） | 验证器产生 |
| target_type | 目标对象类型（§9.3 示例出现 question） | 验证器产生 |
| target_revision_id | 目标修订/对象 ID | 验证器产生 |
| message | 说明消息 | 验证器产生 |
| repair_action | 修复动作，受限枚举（见枚举总表） | 验证器产生 |
| evidence_refs | 证据引用 | 验证器产生 |
| method / reviewer_build | 语义发现另存的方法与复核方构建标识 | 验证器产生 |

不变量：

- 验证器只返回问题，不自行扩大资料权限或关闭检查项（§6.5）。
- 不能通过降低 severity 把 V0/V1/V4 错误改成可忽略警告（§6.3）。
- §9.3 是模拟示例形态，不存在真实执行过的 ValidationRun。

### 5.2 ValidationRun

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| 每层检查结果 | V0–V4 各层结果 | 验证服务产生 |
| 输入 hash | 绑定的精确输入 hash | 系统生成 |
| 政策版本 | 验证政策版本 | 服务记录 |
| 关键问题覆盖 | 任务规格中预先声明的关键问题覆盖 | 服务记录 |
| 未解决项 | 未解决的发现 | 验证服务产生 |
| 可交付判定 | 交付资格判定 | 服务计算 |

不变量：

- 任何相关输入变动使旧验证不再适用于新报告（§6.5）；验证后修改正文或引用清单返回 STALE_VALIDATION，不得保留通过状态（A15）。
- 关键问题和关键结论在任务规格中预先声明，模型不能在验证失败后自行取消其关键地位（§6.3）。
- 长耗时验证不持有数据库写事务（§7.3）。

---

## 6. 操作与幂等（v0.2 §7.4、§8.1）

### 6.1 Operation

导入、解析、结论提交、快照封存、报告渲染分别形成操作单元。

| 字段 | 含义 | 写入口径 |
| --- | --- | --- |
| operation_id | 操作身份 | 宿主/服务生成 |
| idempotency_key | 幂等键 | 调用方提供（写命令必带） |
| lease_generation | 作业租约代际，防旧结果令牌 | 服务维护；取消或改变相关输入时递增 |
| 状态 | accepted、running、succeeded、failed、reconciling、cancelled（§8.2 operation.inspect） | 服务维护 |

不变量：

- 写入意图、作业和任务 revision 在同一业务事务内提交；文件先写临时对象并校验，再登记可见状态（§7.4）。
- 工作进程提交时必须匹配当前作业租约 generation、仍有效的输入规格和授权；进程暂停后恢复也不能提交过期结果（§7.4、A22）。
- 同任务中无关作业的完成不使本作业失效；取消或改变相关输入时递增 generation，使迟到回执失效（§7.4）。
- 相同幂等键和同语义请求返回既有 operation_id；相同键但参数变化返回冲突（IDEMPOTENCY_CONFLICT）。幂等键保留期至少覆盖任务及可重试窗口；显式"重新获取"必须使用新操作身份（§7.4、A23）。
- 请求语义 hash 基于版本化的规范化业务字段计算，排除 request_id 等传输噪声；预期修订参与命令语义（§8.1）。
- 已有幂等结果在核验当前访问权限后返回，不能因当前 revision 已变化而先拒绝一次合法重试（§8.1）。
- SQLite 写入使用短事务并处理 SQLITE_BUSY；模型调用、网页获取和解析不在写事务里。每个连接必须开启并核验 foreign_keys（§7.4）。

---

## 附录 A：数据关系图（v0.2 §3.4 原文）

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

图中的"后续推断"必须保存显式依赖，不凭报告正文里的引用文字推测（§3.4）。

## 附录 B：枚举总表

所有取值均来自 v0.2 原文；"—"表示 v0.2 未逐一给出定义。

| 枚举 | 取值 | 出处 |
| --- | --- | --- |
| 任务运行状态 | Planned、Running、Checking、Waiting、Paused、Reconciling、Done、Failed、Cancelled | §6.4 |
| epistemic_status（结论认识状态） | supported、disputed、insufficient、derived | §4.2 |
| freshness_status | current_in_scope、review_required、out_of_scope | §4.2 |
| relation（候选证据关系） | supports、contradicts、qualifies、context_only | §4.3 |
| 复核结果 judgement | passed_model、passed_human、needs_review、rejected | §4.3 |
| 复核方式 method | model、human | §4.3 |
| delivery_status | draft、delivered_complete、delivered_partial、blocked | §6.4 |
| review_level | model_assisted、human_reviewed_scoped | §6.4 |
| 验证层级 layer | V0、V1、V2、V3、V4 | §6.3 |
| repair_action | repair_anchor、revise_claim、add_evidence、resolve_scope、show_conflict、mark_gap、rerender、reauthorize | §6.5 |
| kind（结论类型） | reported_fact、empirical_result、inference、recommendation | §4.2 |
| 快照状态 | draft、sealed、revoked | §5.1 |
| operation 状态 | accepted、running、succeeded、failed、reconciling、cancelled | §8.2 |
| quality_flags | ocr_text、low_ocr_quality、table_context_required、source_map_incomplete | 附录 A |
| locator kind | pdf_page、text_block、web_snapshot | 附录 A |

### 任务运行状态语义（v0.2 已给出的部分）

| 状态 | v0.2 语义 |
| --- | --- |
| Done | 完成已约定目标（§6.4） |
| Waiting | 等待指定输入、授权或结果核对（§6.4） |
| Paused | 预算已用尽或主动暂停且可恢复；只有显式恢复可从 Paused 回到 Running（§6.4） |
| Reconciling | 外部动作结果不明时进入核对（§8.3 RESULT_UNKNOWN） |
| Planned / Running / Checking / Failed / Cancelled | —（取值见 §6.4；终态不直接重开，后续研究建立关联的新运行） |

### epistemic_status 判定表（v0.2 §4.3 原文）

| 情况 | 计算结果 | 报告行为 |
| --- | --- | --- |
| 至少一条满足范围的支持关系通过所选复核政策，且无重大未处理冲突 | supported | 可按复核等级交付，附证据 |
| 同一适用范围存在支持与反驳，且未解释差异 | disputed | 展示分歧，不单选顺眼的一方 |
| 只有 context_only、无有效证据或仍待复核 | insufficient | 写明缺口；不能作为肯定事实写入 |
| inference 的前提、推导说明和依赖均完整 | derived | 明确标为推断；不显示为直接资料事实 |
| 存在版本或时间不匹配 | freshness_status=review_required | 先判断范围能否收窄，不机械认定反驳 |

### 验证层级（v0.2 §6.3 原文）

| 层级 | 检查内容 | 失败处理 |
| --- | --- | --- |
| V0 身份与结构 | 对象存在、项目一致、修订一致、结构合法、授权有效 | 硬阻断交付 |
| V1 引用完整性 | 锚点范围、原文匹配、hash、页码映射、产物与清单对应 | 硬阻断含错误引用的产物 |
| V2 语义与范围 | 证据是否支持措辞，数字单位和条件一致，冲突是否呈现 | 修订、补证或显式缺口；关键事实不能绕过 |
| V3 研究覆盖 | 子问题、时间范围、来源独立性、反方与限制条件 | 区分完整交付与阶段交付 |
| V4 产物 | 文件存在、hash、引用锚点可用、渲染结构完整 | 硬阻断损坏产物 |

### delivery_status 与 review_level（v0.2 §6.4 原文）

同一报告分别存 delivery_status 与 review_level：delivery_status 为 draft、delivered_complete、delivered_partial 或 blocked；review_level 为 model_assisted 或 human_reviewed_scoped。没有单一的"绝对可信"开关。reviewed 政策下标记人工复核范围，不能宣称全文都已人工审阅。

## 附录 C：设计决定对对象行为的约束（v0.2 §1）

| 编号 | 决定 | 主要约束对象 |
| --- | --- | --- |
| D01 | 引用锚定不可变解析块，不锚定检索 chunk | DocumentBlock、EvidenceAnchor、RetrievalChunk（chunk_id 仅用于检索诊断） |
| D02 | 将资料获取记录与内容版本分开 | Acquisition、SourceVersion、ContentObject |
| D03 | 结论、证据判断、报告分别修订 | ClaimRevision、EvidenceLinkRevision、ReviewRecord、ReportRevision |
| D04 | 区分证据状态、适用范围、复核方式 | epistemic_status、scope、ReviewRecord.method、review_level |
| D05 | 报告先生成受约束的结构树，再渲染 | ReportTree、ReportRevision（见 report-nodes.md） |
| D06 | 报告绑定研究快照与验证记录 | ReportRevision、ResearchSnapshot、ValidationRun |
| D07 | "完整交付"和"阶段交付"使用不同结果状态 | delivery_status（delivered_complete / delivered_partial） |
| D08 | 新版本标记待复核，不自动覆盖旧结论 | ClaimRevision、freshness_status、§7.1 更新流程 |
| D09 | 当前访问策略和删除标记优先于历史快照 | policy_epoch、ContentObject.object_state、快照 revoked、删除账本 |
| D10 | 业务写入单一归口，原生状态不直接访问 | 全部对象：业务数据表只由 Research Core 的服务接口修改（§2） |
