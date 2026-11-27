# 上手问题与默认值

本文件是对话配置的引导参考：聊天智能体按三个核心问题了解用途、资料类型和交付偏好，再生成助理卡片与配置。入口仍是 [CHAT_START.md](../CHAT_START.md)；本页补充每个选项与配置字段的对应关系（架构设计 v0.3 §3.3）。

## 三个核心问题

一次问一个问题；用户已经说明的内容不要重复问。

### 问题 1：你最想让助理帮你做什么？

| 选项 | 对应工作流 | 影响的配置 |
| --- | --- | --- |
| 阅读总结资料 | `document_reading` | `primary_workflow` 与 `enabled_workflows`、默认任务模板 |
| 比较技术方案 | `topic_comparison` | `primary_workflow`、比较维度与适用条件表 |
| 跨资料问答 / 专题研究 | `topic_research` | `primary_workflow`、研究问题覆盖与证据缺口检查 |

首版配置只有三种工作流。"跨资料问答"与"专题研究"对应同一工作流 `topic_research`，交付时按研究问题的覆盖方式区分。用户的主选择写入 `primary_workflow`，其选择（含已说明的其他需求）写入 `enabled_workflows`。

### 问题 2：你平时主要使用哪类资料？

| 选项 | 对应 `source_types` 取值 | 影响的配置 |
| --- | --- | --- |
| 公开网页 | `public_web` | 资料处理路径 |
| 自己提供的文档 | `user_provided_documents` | 资料处理路径 |
| 以后接入本地资料库 | `local_library` | 记录为未来意图；对应 `needs_runtime_binding`，不影响当前试用 |

选择只表示意图，不产生任何访问权限。选择 `local_library` 时保持 `runtime_binding_status=unbound`，并在助理卡片中写明"本地资料库尚未连接"。

### 问题 3：你希望它如何交付结果？

| 选项 | 对应配置取值 |
| --- | --- |
| 简短结论 | `preferences.detail_level=concise` |
| 详细报告 | `preferences.detail_level=detailed` |
| 对比表 | Markdown 表格优先（输出格式仍是 `output_format=markdown`，不属于独立字段） |
| 中文 | `preferences.language=zh-CN` |
| 先给结论 / 先列证据 | `preferences.answer_order=conclusion_then_evidence` / `evidence_then_conclusion` |
| 少追问 / 先问清再做 | `preferences.clarification=only_when_material` / `ask_upfront` |

## 默认值

用户没有说明时使用以下默认值，不必逐项追问：

| 项 | 默认值 |
| --- | --- |
| 语言 | 中文（`language=zh-CN`） |
| 输出格式 | Markdown（`output_format=markdown`） |
| 回答顺序 | 先结论后证据（`answer_order=conclusion_then_evidence`） |
| 事实与推断 | 明确区分事实、推断和建议（`distinguish_inference=true`） |
| 试用资料 | 只用公开样例（`starter_trial=public_sample_only`） |
| 追问方式 | 仅当缺失信息影响方向时追问（`clarification=only_when_material`） |
| 绑定状态 | `runtime_binding_status=unbound` |

核心证据约束 `citations_required`、`distinguish_inference`、`show_evidence_gaps` 固定为 true，不属于可协商的偏好；用户要求关闭时，解释研究内核约束并保留（验收场景 O10）。

## 何时补问

三个问题之外，只在以下情况补问：

- 缺失信息会改变任务方向（如比较对象、研究问题范围）。
- 涉及数据边界：用户提到私人资料、上传内容或本地环境时，确认数据流向再继续。

不为减少问题数量而跳过关键边界；也不为"收集完整"而扩大提问范围。

## 首次配置不索取

- 密码、API key、cookie 或其他凭据。
- 整个私人知识库或私人正文；私人内容等用户明确选择处理环境、了解数据流向后再接入。
- 显卡、端口、数据库等运行环境信息；本地运行是单独的后续路径（见 [completion-states.md](completion-states.md)）。

首次对话只需要资料类型与偏好，用 [公开样例](../samples/STARTER.md) 完成试用。
