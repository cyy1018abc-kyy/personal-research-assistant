# Personal Research Assistant

通过普通聊天配置适合自己的研究与知识管理助理。

**当前阶段：对话流程原型与研究内核基础实现。** 本仓库提供上手说明、配置 Schema、工作流模板、公开样例、P0 契约文档，以及资料存储与摄入、证据与报告逻辑、操作记录与幂等层的代码和测试。完整本地运行服务、图形化导入向导与 OpenClaw 适配尚未实现。

## 从这里开始

把本仓库链接交给你常用的聊天智能体，并发送：

> 请阅读这个项目的 CHAT_START.md。我想配置一个适合自己的研究助理。请用少量问题了解我的用途、资料类型和输出偏好，生成助理卡片与配置，再用仓库中的公开样例带我完成一次试用。请区分配置生成、对话试用和本地运行的完成状态。

如果聊天智能体无法读取链接，打开 [CHAT_START.md](CHAT_START.md)，将内容复制到对话中。无需先选择显卡、数据库或模型端口。

## 你会得到什么

- 一张可直接修改的助理卡片。
- 一份可保存的 [专属配置档案](profiles/example.json)。
- 资料阅读、技术比较或专题研究的默认工作方式。
- 一次使用 [公开模拟资料](samples/STARTER.md) 的对话试用。

“专属”体现为研究步骤、报告结构、语言和追问方式。实际工具、持久记忆与后台执行取决于所使用的宿主及后续运行环境。

## 三种完成状态

| 状态 | 实际含义 |
| --- | --- |
| 配置就绪 | 需求与偏好已整理，并记录检查方法 |
| 对话试用通过 | 当前会话实际完成了样例任务并检查依据 |
| 本地运行就绪 | 目标环境已完成绑定并通过运行验证；尚待实现 |

生成 JSON 不代表已经部署。初次配置和试用只需要公开样例，不需要上传私人知识库或提供密码、cookie、API key。

## 设计方向

研究结果应能沿着“报告 → 结论 → 证据片段 → 资料版本”回到原文，并明确呈现推断、条件和资料缺口。

拟议运行架构采用 OpenClaw 作为交互与主 Agent 底座，Research Core 管理资料、证据、任务和报告验证。该架构仍需适配验证。

详见 [架构与路线图](docs/ARCHITECTURE.md) 与 [完整设计和研究文档索引](docs/README.md)。

## 仓库导航

| 文件 | 用途 |
| --- | --- |
| [CHAT_START.md](CHAT_START.md) | 普通聊天的配置与试用流程 |
| [PROJECT_MANIFEST.json](PROJECT_MANIFEST.json) | 当前入口、能力和实现状态 |
| [profiles/assistant-profile.schema.json](profiles/assistant-profile.schema.json) | 专属配置的结构约束与校验规则 |
| [profiles/example.json](profiles/example.json) | 不含凭据和私有正文的配置示例 |
| [onboarding/](onboarding/) | 三问流程与完成状态说明 |
| [workflows/research/](workflows/research/) | 资料阅读、技术比较、专题研究模板 |
| [samples/STARTER.md](samples/STARTER.md) | 可直接复制的模拟资料与首个任务 |
| [samples/expected-results.md](samples/expected-results.md) | 样例预期结果与自检对照 |
| [contracts/](contracts/) | P0 契约冻结：锚点 Schema、对象字典、错误码与接口清单 |
| [research-core/](research-core/) | 引用校验、资料存储与摄入、证据与报告逻辑、操作记录与幂等层及测试 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 产品边界、研究内核和实施路线 |
| [docs/README.md](docs/README.md) | 全部架构、30 天计划、完整蓝图与研究资料索引 |
| [docs/design/](docs/design/) | 设计文档 v0.1–v0.3 归档全文 |
| [AGENTS.md](AGENTS.md) | 面向编程智能体的维护说明 |

## 下一步

实施方案见 [下一阶段：可恢复的研究闭环与聊天宿主接入](docs/planning/next-stage-research-loop-v0.1.md) 和 [N01–N10 任务表](docs/planning/next-stage-tasks-v0.1.csv)。先完成持久化与接口设计，再验收工程闭环（G1）及真实聊天宿主体验（G2）；当前为方案阶段。

配置 Schema、三个工作流模板与 P0 契约文档已就位，P2–P4 的存储、资料及纯逻辑模块和 P5 操作记录与幂等模块已有实现。接下来：邀请首用者检验对话上手流程；验证 OpenClaw 适配（P1）；补齐证据逻辑的存储接线、验证服务与检索服务，连接操作恢复流程，完成“资料导入 → 证据 → 带引用报告”的端到端验收。基础模块存在及其测试文件齐备，不等于完整工作包或本地运行已验收。

欢迎通过 Issues 反馈上手中断的位置、希望改善的工作流和配置迁移需求。请使用模拟资料描述问题，不在公开 Issue 中附上凭据或私人文档。
