# 完成状态定义

对话配置与本地运行使用同一套完成状态词汇。每个状态列出需要的证据与不代表的内容，避免把配置生成说成部署成功（架构设计 v0.3 §9.2）。

## 五个完成状态

| 状态 | 含义 | 需要什么证据 | 不代表什么 |
| --- | --- | --- | --- |
| `profile_draft` | 配置草案 | 用户需求已整理成配置或助理卡片 | 用户已认可；结构已程序验证 |
| `profile_ready` | 配置就绪 | 用户核对关键偏好；记录采用的检查方法 | 运行时已安装 |
| `conversation_trial_passed` | 对话试用通过 | 当前会话用公开样例实际产出，并通过约定检查（引用、条件、证据缺口） | 后台常驻、记忆持久化或本地离线处理 |
| `runtime_configured` | 运行环境已配置 | 目标向导生成 RuntimeBindings 并完成配置校验 | 真实研究任务已成功 |
| `runtime_trial_passed` | 运行试用通过 | 目标环境执行样例并产生运行回执 | 覆盖所有环境与能力；只覆盖已测部分 |

## 阻塞与缺口状态

| 状态 | 触发条件 | 处理方式 |
| --- | --- | --- |
| `blocked_on_project_read` | 聊天智能体无法读取项目入口或样例 | 引导用户复制简版说明或样例文本，明确限定范围后继续；不声称已读取整个仓库 |
| `needs_runtime_binding` | 缺少模型、资料或服务的绑定 | 保持 `runtime_binding_status=unbound`；本地运行进入后续导入路径（设计目标，尚未实现） |

## 当前实现边界

- `profile_draft`、`profile_ready`、`conversation_trial_passed` 可由当前聊天流程产生。
- `runtime_configured`、`runtime_trial_passed` 依赖尚未实现的目标导入向导与运行环境（v0.3 §10）；当前仓库不能产生这两个状态的回执。
- 阻塞状态可与完成状态并存，例如"配置就绪（profile_ready）且本地未连接（needs_runtime_binding）"。

## 检查方法 check_method

每个配置或试用结论旁记录检查方式：

| 取值 | 含义 | 例子 |
| --- | --- | --- |
| `self_checked` | 纯文字检查，未运行程序 | 聊天中人工核对字段、引用与缺口说明 |
| `program_validated` | 真实程序校验，需说明校验范围 | `node profiles/tools/validate-profile.mjs profiles/example.json` 通过（仅覆盖结构字段） |

- 纯文字自检不得标为 `program_validated`；程序校验通过也只覆盖所列范围，不等于研究质量审阅。
- 试用的关键事实仍要回到原文核对；"语言风格符合偏好"不能代替研究质量。
- 校验工具与范围见 [profiles/assistant-profile.schema.json](../profiles/assistant-profile.schema.json) 与 [profiles/tools/validate-profile.mjs](../profiles/tools/validate-profile.mjs)。

## 状态报告方式

结束时逐项列出已完成与未完成状态，不笼统报"失败"或"全部配置成功"。例如：

> profile_ready、conversation_trial_passed、needs_runtime_binding。

状态可以并存，也可以被阻塞状态解释：流程显示已完成的部分及下一步。
