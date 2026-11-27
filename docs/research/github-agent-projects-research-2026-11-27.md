# 过去十二个月 GitHub 智能体搭建项目深度研究报告

> 公开归档副本 · [文档索引](../README.md)
> 历史研究资料，保留编写时的统计、判断与选型。引用链接用于复查；本次上传未重新核验版本、评级或事件描述。

## 执行摘要

本报告以 **2025 年 11 月 27 日至 2026 年 11 月 27 日** 为观察窗口，重点筛选 GitHub 上仍持续提交、发布版本，并且能直接用于搭建“Agent / 多智能体 / Agent Workflow”的开源框架。综合仓库活跃度、架构完整性、模型开放程度、部署能力、生产治理、安全性与社区规模后，我建议重点关注六个项目：**OpenAI Agents SDK、Google ADK、LangGraph、CrewAI、Pydantic AI、Mastra**；另将 **Microsoft Agent Framework** 列为“高潜力但当前需谨慎”的观察项目，因为其 Python 元包在 2026 年 11 月发生了供应链安全事件。[^ref-1][^ref-2][^ref-3][^ref-4][^ref-5][^ref-6]

如果按“现在开始新项目”的综合优先级排序，我的结论是：**LangGraph 最适合复杂、长期运行、状态化的生产 Agent；Google ADK 最适合需要完整 Agent 生命周期、Google Cloud/A2A/MCP 集成的企业团队；OpenAI Agents SDK 最适合快速构建轻量、多智能体和工具调用应用；Pydantic AI 最适合重视类型安全、可测试性和 Python 工程质量的团队；Mastra 是 TypeScript/Node 技术栈中当前最值得关注的 Agent 框架之一。** CrewAI 的优势是多智能体抽象极易理解、开发体验成熟，但大型系统建议将自主 Crew 包在确定性的 Flow 外层，而不是把整个业务流程都交给自由协作的 Agent。[^ref-7][^ref-8][^ref-9][^ref-10][^ref-11][^ref-12]

从近一年的技术演化看，Agent 框架已明显从“角色扮演 + Prompt + Tool”进入第二阶段：**持久化状态、可恢复执行、Human-in-the-loop、MCP、模型路由、沙箱、评测、Tracing、权限控制和长期记忆正在成为基础设施能力**。LangGraph 的 checkpoint/durable execution、ADK 的 Workflow Runtime/A2A、OpenAI Agents SDK 的 guardrail/MCP/handoff、Pydantic AI 的 typed agent loop 与 Harness、Mastra 的 durable workflow 和 MCP server 都体现了这一趋势。[^ref-9][^ref-8][^ref-13][^ref-14][^ref-11]

## 研究范围与项目对比

这里的“最近项目”并不要求仓库在过去 12 个月才创建，而是要求 **过去 12 个月持续活跃，并且当前仍在进行功能开发或版本发布**。例如 LangGraph 和 CrewAI 创建时间更早，但截至 2026 年 11 月依然有密集提交和版本发布；相反，AutoGen 虽然历史影响巨大，但 Microsoft 已将原仓库归档并明确推荐新项目迁往 Microsoft Agent Framework，因此本报告不再把 AutoGen 作为新项目首选。[^ref-15][^ref-16]

| 项目 | 主语言 | 模型支持 | 主要部署方式 | 许可 | GitHub Stars* | 最近提交 | 最近稳定发布 |
|---|---|---|---|---|---:|---|---|
| [OpenAI Agents SDK](https://github.com/openai/openai-agents-python) | Python | OpenAI 原生；Any-LLM / LiteLLM / 自定义 Provider | 本地、任意 Python 服务/容器/云 | MIT | ~31k | 2026-11-25 | v0.26.0，2026-11-24 |
| [Google ADK](https://github.com/google/adk-python) | Python | Gemini、Claude、LiteLLM、Ollama 等 | 本地、Agent Runtime、Cloud Run、GKE | Apache-2.0 | ~22.4k | 2026-11-26 | v2.15.1，2026-11-24 |
| [LangGraph](https://github.com/langchain-ai/langgraph) | Python | 模型无关；LangChain 或直接客户端 | 本地、LangSmith/Agent Server、自托管 | MIT | ~45.4k | 2026-11-26 | 1.2.24，2026-11-20 |
| [CrewAI](https://github.com/crewAIInc/crewAI) | Python | 多 Provider；支持本地 Ollama | 本地、CrewAI AMP、云/本地部署 | MIT | ~61.2k | 2026-11-26 | 1.15.45，2026-11-24 |
| [Pydantic AI](https://github.com/pydantic/pydantic-ai) | Python | OpenAI、Anthropic、Gemini、Bedrock、Vertex、Azure、本地模型 | 本地、自建服务/容器、企业 Gateway | MIT | ~21.4k | 2026-11-26 | v2.75.0，2026-11-25 |
| [Mastra](https://github.com/mastra-ai/mastra) | TypeScript | 40+ Provider / Model Router | Node/Next、独立 Server、Mastra Platform、Docker | 核心 Apache-2.0；`ee/` 企业许可 | ~29.8k | 2026-11-26 | @mastra/core 1.86.0，2026-11-25 |
| [Microsoft Agent Framework](https://github.com/microsoft/agent-framework) | Python / .NET / Go | Foundry、OpenAI、Claude、Gemini、Ollama 等 | 本地、Foundry、自托管 | MIT | ~14k 级 | 2026-11-13** | Python 1.26.0 为当前官方建议安全上限 |

\* Stars、Issues、PR 等数字是 2026-11-27 前后抓取的快照，GitHub 实时数字会继续变化。OpenAI 当前约 55 个 open issue、16 个 open PR；Google ADK 约 292 issue、334 PR；LangGraph 约 373 issue、128–129 PR；CrewAI 约 454–500 issue、800+ PR；Pydantic AI 约 1.5k issue、570 左右 PR；Mastra 约 540 issue、379 PR。高 issue/PR 数并不自动意味着质量差，往往也反映仓库规模、发布频率和社区参与度。[^ref-1][^ref-17][^ref-18][^ref-3][^ref-4][^ref-5][^ref-19][^ref-20]

贡献者维度上，公开索引显示 Google ADK 已达到约 430 名贡献者，LangGraph 在 2026-10-01 的抽样统计约 287 名，CrewAI 总贡献者约 326、过去一年活跃贡献者约 115，Pydantic AI 约 475，Mastra 在 1.0 发布时已超过 300 名、当前第三方索引约 466；这些数字来自 GitHub 数据索引或项目公开统计，应视为近似值而非 GitHub 官方实时计数。[^ref-21][^ref-22][^ref-23][^ref-24][^ref-25][^ref-26][^ref-27]

## 重点项目详述

**OpenAI Agents SDK。** README 和官方文档把它定位为“轻量但强大的多智能体工作流框架”。核心抽象很少：`Agent`、`Runner`、Tool、Handoff、Guardrail、Session 和 Tracing。Agent 本身由模型、instructions、tools、handoffs 和 guardrails 组成，Runner 负责完整 agent loop；多 Agent 协作既可以通过 handoff 把控制权转移给另一个 Agent，也可以把其他 Agent 当工具调用。它的最大优点是 API 面积小、学习成本低，并且工具调用、MCP、审批、人机协同和 trace 已进入框架核心。[^ref-7][^ref-13][^ref-28]

模型层默认面向 OpenAI Responses API，同时保留 Chat Completions；2026 年的 SDK 已提供 MultiProvider、Any-LLM 和 LiteLLM 路由，因此并非只能连接 OpenAI，但官方明确将 LiteLLM 标注为 best-effort/beta，并提醒不同后端在 structured output、tool calling、usage reporting 等能力上可能存在差异。由此推断，它最适合 **OpenAI-first、需要逐步扩展多模型** 的团队，而不是一开始就要求完全同质化跨 Provider 行为的场景。[^ref-29][^ref-30]

安全方面是该 SDK 的明显强项：function tool 和 MCP 工具可配置 input/output guardrail，敏感 MCP 工具可以要求 approval；同时需要注意 output guardrail 通常在最终 Agent 输出后执行，如果工具已经产生副作用，最终输出 guardrail 无法“撤销”该副作用，因此生产系统仍应在 **工具执行前** 做权限、参数和审批控制。Tracing 默认开启，且官方指出使用 Zero Data Retention 策略的组织无法使用 OpenAI-hosted tracing，因此处理高敏数据时需明确 trace 数据策略。[^ref-31][^ref-13][^ref-28]

社区状态非常健康：约 31k stars、5.1k forks，2026-11-24 发布 v0.26.0，11 月 25 日仓库仍更新；当前 open issues 约 53–55，open PR 数量相对较低，说明维护队列相比一些大型框架更集中。[^ref-32][^ref-1][^ref-33][^ref-34]

**Google ADK。** ADK 2.0 已从早期的 Gemini Agent SDK 演变成完整的 Agent Runtime 工具箱。README 明确强调它是 model-agnostic、deployment-agnostic，并加入 graph-based Workflow Runtime，支持 routing、fan-out/fan-in、loop、retry、状态管理、动态节点和 Human-in-the-loop。官方生态同时包含 Python、Java、Kotlin、Go 与 TypeScript 实现，Python 仓库目前仍是主线之一。[^ref-8]

模型方面，官方资料明确列出 Gemini、Claude、LiteLLM、Ollama 等，意味着既可走远程 API，也可以接本地模型；工具层有普通 function tools、MCP、Google Cloud 工具，以及 Agent-to-Agent/A2A 体系。2026-11 的 v2.15.x 版本还在持续改进 A2A streaming、tool validation、sandbox isolation、RAG memory 和多次运行可靠性评测，说明其重点已经从“Agent demo”转向运行时与治理。[^ref-35][^ref-36]

ADK 在部署方面是六个项目里最完整的一组：本地运行之外，Google 的 Agents CLI 可以直接部署到 **Agent Runtime、Cloud Run 或 GKE**；生产蓝图 Esmeralda 还展示了 Agent Identity、Agent Gateway、私有 MCP Server、Apigee quota、Model Armor 和 Terraform/Terragrunt 等零信任构建方式。[^ref-37][^ref-38]

但 ADK 的灵活度也带来复杂度。当前 issue 列表中仍能看到 A2A、workflow resume、LiteLLM retry、MCP resource、session state 等边缘问题；2026-11-27 当天 GitHub 显示约 292 个 open issue 和 334 个 open PR。因此对 5–20 人以上的平台团队很有吸引力，但只做单 Agent API 的小团队可能会觉得体系偏重。[^ref-17][^ref-18]

安全上值得特别注意 Google 的部署工具行为：Agents CLI 文档明确提示 `.env` 默认可能被复制到部署环境，因此不应把 API key 和生产 secrets 直接留在 `.env` 后部署；应使用 Secret Manager。另一方面，Cloud Run 默认以私有方式部署，并且默认关闭 trace 中的 prompt 内容捕获，说明 Google 在生产默认值上已有较强的安全意识。[^ref-39]

**LangGraph。** LangGraph 与大多数“Agent SDK”最大的区别在于它本质上是一个 **持久化状态机/图执行引擎**。它把 Agent 拆成 node、state、edge、checkpoint 和 interrupt；节点之间显式传递状态，可以暂停、恢复、重试、分支和循环。因此，它非常适合支付审批、客服、SQL/数据库代理、研究型 Agent、长任务和任何需要“失败后从中间继续”的系统。[^ref-9][^ref-40]

LangGraph 的 durable execution 在 node 边界做 checkpoint，Human-in-the-loop 使用 `interrupt()` 暂停并保存状态；官方文档说明默认异步 durable 模式下 checkpoint 写入不会阻塞正常执行，也可以改为更严格的 sync durability。这类设计使 LangGraph 在生产可靠性上明显优于只提供 while-loop agent runner 的轻量 SDK，但代价是开发人员必须显式思考 state schema、节点粒度、错误恢复和 replay。[^ref-9]

模型层高度解耦。LangGraph 本身不要求使用特定厂商，可以通过 LangChain model integrations，也可以在 node 内直接调用模型 SDK；Deep Agents 文档进一步明确支持 frontier 和 open models。持久化层可使用 LangGraph store/checkpointer，在 LangSmith 部署中则通常以 PostgreSQL 保存 thread、run、assistant、memory 和 checkpoint，Redis 用于 worker 通信和临时元数据。[^ref-41][^ref-42]

截至 2026-11-26，仓库约 45.4k stars、7.9k forks、约 370 个 open issue、129 个 open PR，最新版本 1.2.24 于 11 月 20 日发布。其第三方 GitHub API 快照在 2026-10-01 统计约 287 名贡献者，是当前最成熟的 Agent orchestration 社区之一。[^ref-43][^ref-44][^ref-45][^ref-22]

它的主要限制不是能力不足，而是“太底层”：简单问答机器人用 LangGraph 往往属于过度工程；另外如果使用 LangSmith 托管、tracing 或云控制面，还需额外考虑数据驻留、成本以及平台依赖。比较适合有平台工程或后端工程能力的中型以上团队。[^ref-42][^ref-46]

**CrewAI。** CrewAI 仍然是最直观的多智能体框架之一：Agent 拥有 role、goal、tools，Task 定义任务，Crew 负责多个 Agent 协作；新版本则越来越强调 **Flow 外层确定性控制 + Crew 内层自主执行**。官方 quickstart 明确称 Flows 是 production app 推荐结构，由 Flow 管理 state 和 execution order，在某个步骤内部再启动 Crew。[^ref-47][^ref-12][^ref-48]

这种设计非常适合研究报告、市场分析、销售线索、内容生成、文档处理、跨系统自动化等“任务可以分角色”的业务场景。工具、memory、knowledge、Pydantic structured output 和 MCP 都能直接接入；模型可通过其 LLM 层切换，并且 README 明确给出了 Ollama 本地模型的使用路径。[^ref-49][^ref-50]

CrewAI 的优势是体验好、模板多、概念容易向产品和业务解释；劣势是高度自主的 Crew 在复杂业务状态机中较难测试和重放。因此生产系统更建议让 Flow 承担确定性逻辑、权限边界和关键状态，把 Crew 限定在某个明确任务中。这个结论与 CrewAI 自己的 production architecture 指南方向一致。[^ref-51][^ref-52]

社区是六个项目中最大的之一：约 61.2k stars、9.3k forks；2026-11-24 发布 1.15.45，最近版本持续修复 credential validation、文件路径约束、依赖 CVE、模型兼容和 artifact 管理。第三方统计显示总贡献者约 326，过去一年有约 115 名活跃贡献者、合并约 882 个 PR。[^ref-53][^ref-23][^ref-24]

**Pydantic AI。** Pydantic AI 的核心卖点不是“多 Agent 花样最多”，而是 **类型安全**。Agent 对 dependency type 和 output type 都是泛型；`@agent.tool` 的参数通过 Pydantic schema 校验，结构化输出与工具定义能被 IDE、mypy/pyright 和测试框架理解。这使它非常适合金融、数据服务、企业 API、结构化 RAG 和需要严格输入输出契约的系统。[^ref-54][^ref-55][^ref-56]

模型开放性非常强：官方文档明确支持 OpenAI、Anthropic、Gemini、Bedrock、Vertex AI、Azure OpenAI 以及本地模型，通常仅需替换模型字符串。可通过 dependency injection 做数据库连接、HTTP client、用户上下文等资源注入，在测试中也容易替换依赖。[^ref-57]

2026 年 Pydantic AI 的变化非常明显：除了基础 agent loop，还出现了 `pydantic-ai-harness`，加入 workspace、file/shell tools、memory、sub-agent、context management 和 Coder 一类长任务 Agent；Capabilities 可以把 tools、instructions、model settings、hooks 封装成可复用模块。换句话说，它已经从“typed agent SDK”向完整 agent harness 演进。[^ref-58][^ref-14]

其短板是仓库目前变化速度极快。2026-11-25 已发布 v2.75.0，11 月 26 日继续有大量提交，GitHub 当前约 1.5k open issues 和 500+ open PR，意味着 API 和内部模块仍处在高速演进期。对生产团队而言应明确锁版本并做升级测试。[^ref-59][^ref-60][^ref-5]

值得肯定的是其安全响应机制：2026-11-24 release notes 公开披露并修复了 `PlaywrightBrowser` 对 IPv6 site-local/NAT64 等地址过滤不足导致潜在 SSRF/metadata 访问的问题。这说明 Harness 提供浏览器和代码执行能力后，攻击面已和传统应用服务器一样需要严肃管理。[^ref-59]

**Mastra。** 对 TypeScript/Node 团队而言，Mastra 是最完整的 Agent 框架之一。它把 Agent、graph workflow、tools、memory、RAG、eval、observability、MCP server 和 Studio 放在同一套 TypeScript 体系中，并可直接集成 React、Next.js、Vercel AI SDK UI 和 CopilotKit。README 称 Model Router 可连接 40+ provider。[^ref-11][^ref-61]

架构上，Agent 负责开放式目标和工具调用，Workflow 用 `.then()`、`.branch()`、`.parallel()` 提供显式控制，execution state 可以持久化后暂停和恢复；同时任意 workflow 还能直接作为 Agent tool。这个模式与 LangGraph 的思路相似，但 TypeScript 开发体验更贴近现代 Web 应用。[^ref-11][^ref-62]

它对 MCP 的支持尤其完整：可以作为 MCP client，也可以把 Mastra 中已有的 Agent、workflow、tool 暴露成 MCP server；内置 MCP endpoint 复用 HTTP 层现有的 validation、authentication、RBAC、FGA 和 ownership 检查，而不是另建一套未受保护的工具入口。[^ref-63][^ref-64]

部署可使用 Mastra Platform 一键构建 Docker image，也可以把 server 部署到自己的 Node/容器基础设施。官方明确提醒：默认平台部署在版本切换时不能保证长时间 streaming turn 一定完成，因此长任务应使用 durable agent + persistent storage，或者由客户端处理断流恢复。[^ref-65][^ref-66]

许可需要特别留意：核心和绝大多数代码是 Apache-2.0，但任何 `ee/` 目录使用 Mastra Enterprise License，生产使用这些企业功能需要商业许可。这比 MIT 项目多一层法务审查。[^ref-11]

## 搭建步骤与示例架构

下面给出六个重点项目的最小可运行路径。命令基于各项目当前官方文档，生产环境应锁定版本而不是长期使用 `latest`。[^ref-8][^ref-67][^ref-61]

**OpenAI Agents SDK**

```bash
python -m venv .venv
source .venv/bin/activate
pip install openai-agents
export OPENAI_API_KEY=...
```

```python
from agents import Agent, Runner, function_tool

@function_tool
def get_order(order_id: str) -> str:
    return f"{order_id}: shipped"

agent = Agent(
    name="Support",
    instructions="Help users with orders.",
    tools=[get_order],
)

result = Runner.run_sync(agent, "Check order A123")
print(result.final_output)
```

```mermaid
flowchart LR
    U[User] --> R[Runner]
    R --> A[Agent]
    A --> M[Model]
    M -->|tool call| T[Function / MCP Tool]
    T --> M
    M -->|handoff| A2[Specialist Agent]
    A2 --> R
    R --> G[Guardrails]
    G --> O[Output]
```

这套架构最适合“单 Agent 起步，逐渐增加工具和专家 Agent”。如果要使用非 OpenAI 模型，可安装 LiteLLM extra 或自定义 ModelProvider，但生产前应分别验证 tool calling 与 structured output。[^ref-7][^ref-29]

**Google ADK**

```bash
python -m venv .venv
source .venv/bin/activate
pip install google-adk
adk create my_agent
cd my_agent
adk run
```

官方要求 Python 3.11+，并建议使用对应 Python 版本的 constraints 文件降低 transitive dependency 风险。[^ref-8]

```mermaid
flowchart LR
    U[User / A2A Client] --> RT[ADK Runtime]
    RT --> WF[Workflow Graph]
    WF --> A1[Agent]
    WF --> A2[Agent]
    A1 --> L[Gemini / Claude / Ollama]
    A2 --> L
    A1 --> MCP[MCP / Tools]
    WF --> S[Session / Memory]
    RT --> E[Eval + Telemetry]
```

本地完成后可以继续：

```bash
agents-cli create my-agent -a adk_python -d cloud_run
agents-cli deploy
```

部署目标也可以改成 `agent_runtime` 或 `gke`。生产时不要把 secrets 直接留在 `.env` 中随部署复制，应改用 Secret Manager。[^ref-37][^ref-39]

**LangGraph**

```bash
pip install -U langgraph
```

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    text: str

def work(state: State):
    return {"text": state["text"].upper()}

g = StateGraph(State)
g.add_node("work", work)
g.add_edge(START, "work")
g.add_edge("work", END)

app = g.compile()
print(app.invoke({"text": "hello"}))
```

```mermaid
flowchart LR
    I[Input] --> N1[Node: classify]
    N1 -->|research| N2[Research Agent]
    N1 -->|action| N3[Action Node]
    N2 --> CP[(Checkpoint)]
    N3 --> CP
    CP --> H{Human approval?}
    H -->|yes| N4[Execute]
    H -->|no| N5[Revise]
    N5 --> CP
    N4 --> O[Output]
```

真正生产化时应加入 PostgreSQL/Redis checkpointer 或 LangSmith deployment，使 thread、checkpoint 和 long-term memory 可恢复。LangGraph 的设计重点就是把 Agent 变成显式状态图，因此不要在一个 node 中塞入过多不可恢复的副作用。[^ref-9][^ref-42]

**CrewAI**

```bash
pip install crewai
crewai create crew research_team
cd research_team
crewai install
crewai run
```

```mermaid
flowchart LR
    T[Trigger] --> F[Flow]
    F --> C1[Crew: Research]
    C1 --> A1[Researcher]
    C1 --> A2[Analyst]
    A1 --> Tools[Search / MCP / APIs]
    A2 --> LLM[LLM]
    C1 --> F
    F --> V[Deterministic validation]
    V --> O[Output]
```

生产建议采用 **Flow → Crew → Flow**，而非让多个 Agent 直接控制整个业务状态。Flow 负责审批、状态、重试和结果校验，Crew 负责开放式推理。[^ref-12][^ref-51]

**Pydantic AI**

```bash
pip install pydantic-ai
```

```python
from pydantic import BaseModel
from pydantic_ai import Agent

class Result(BaseModel):
    answer: str
    confidence: float

agent = Agent(
    "openai:gpt-5.6-sol",
    output_type=Result,
)

result = agent.run_sync("Explain agent orchestration.")
print(result.output)
```

```mermaid
flowchart LR
    U[Input] --> A[Typed Agent]
    A --> M[Model Provider]
    M --> T[Typed Tool]
    T --> D[Dependency Injection]
    D --> M
    M --> V[Pydantic Validation]
    V -->|invalid| M
    V -->|valid| O[Typed Output]
    A --> H[Harness / Memory / Sandbox]
```

它的典型价值是让 Agent 的输入、依赖、tool schema 和 output schema 都进入静态类型与运行时校验体系。若要做长任务、文件操作或代码执行，再引入 `pydantic-ai-harness`，不要从第一天就给基础 Agent shell 权限。[^ref-55][^ref-14]

**Mastra**

```bash
npm create mastra@latest my-agent -- --llm openai
cd my-agent
npm run dev
```

然后可在本地 `http://localhost:4111` 的 Mastra Studio 调试 Agent、workflow 和 tools。[^ref-11][^ref-61]

```mermaid
flowchart LR
    UI[React / Next.js] --> S[Mastra Server]
    S --> A[Agent]
    S --> W[Workflow]
    A --> MR[Model Router]
    A --> T[Tools]
    T --> MCP[MCP Servers]
    W --> DB[(Persistent Storage)]
    A --> OBS[Eval / Observability]
    W --> HITL[Human-in-the-loop]
```

如果部署到官方平台：

```bash
npm install -g mastra
mastra deploy
```

长任务应使用 persistent storage/durable execution，避免滚动部署时长连接中断导致任务丢失。[^ref-65][^ref-66]

## 推荐项目与排序

下面的排序不是简单按 stars，而是把 **易用性、可扩展性、生产就绪度** 分开评估。

| 综合推荐 | 项目 | 易用性 | 可扩展性 | 生产就绪度 | 最适合 |
|---|---|---:|---:|---:|---|
| 第一 | LangGraph | 3.5/5 | 5/5 | 5/5 | 复杂工作流、长任务、企业后台 Agent |
| 第二 | Google ADK | 4/5 | 5/5 | 4.5/5 | Google Cloud、A2A、多 Agent 平台 |
| 第三 | OpenAI Agents SDK | 5/5 | 4/5 | 4.5/5 | 快速 Agent 产品、OpenAI-first |
| 第四 | Pydantic AI | 4/5 | 4.5/5 | 4.5/5 | 类型安全、API/金融/数据系统 |
| 第五 | Mastra | 4.5/5 | 4.5/5 | 4/5 | TypeScript、Next.js、Web Agent |

**易用性第一名是 OpenAI Agents SDK。** Agent、Runner、Tool、Handoff 四五个核心概念就足以完成绝大多数原型，且文档与示例非常集中。它的主要风险是非 OpenAI Provider 的能力不一定完全一致，因此多模型团队要建立 provider compatibility test。[^ref-7][^ref-29]

**可扩展性第一名是 LangGraph。** 它不试图隐藏状态机，而是让状态、流程、重试、人工介入和恢复成为显式概念；复杂度高，但系统规模越大，这种显式控制越有价值。[^ref-9]

**生产平台综合能力最完整的是 Google ADK。** 它同时覆盖 workflow、model abstraction、A2A、MCP、evaluation、telemetry、Cloud Run/GKE/Agent Runtime 和安全身份体系。如果公司已经使用 Google Cloud，其优势会进一步放大。[^ref-8][^ref-37][^ref-38]

**Pydantic AI 是工程质量优先团队的最佳选择。** 当 Agent 需要和数据库、支付、CRM、风控等严格 schema 系统交互时，typed dependency、validated tools 和 typed outputs 能显著减少“模型给出一个长得像 JSON 但业务不能用”的错误。[^ref-54][^ref-56]

**Mastra 是 TypeScript 生态推荐首选。** 对已有 React/Next/Node 团队而言，它避免了单独维护 Python Agent 服务，并且 MCP、workflow、tool、UI 和 deployment 都在同一个工程生态。需要提前审查 `ee/` 企业许可边界。[^ref-11][^ref-63]

CrewAI 我会放在这五个之后，不是因为成熟度不足，而是它更偏“高层 Agent 协作范式”。对市场研究、内容生产、内部自动化非常合适；如果核心业务涉及金额、数据库写入或长期状态，我更倾向于用 LangGraph/ADK/Flow 式确定性控制层包住 Crew。[^ref-12][^ref-51]

Microsoft Agent Framework 本来很可能进入前五：它提供 Python/.NET、graph workflow、middleware、OpenTelemetry、MCP、declarative agents 和 Foundry hosting，并且微软明确将其作为 AutoGen 的后继方向。[^ref-68][^ref-69] 但在 **2026 年 11 月 17 日**，PyPI 上的 `agent-framework` 1.26.1 和 1.26.2 被未经授权发布并包含 credential stealer；微软于 **11 月 25 日** 公告，建议没有安装恶意版本的用户暂时锁定 `agent-framework==1.26.0`，而安装过 1.26.1/1.26.2 的环境应视为已被攻陷并旋转所有可访问凭证。以今天 **2026 年 11 月 27 日** 的信息来看，我不会把它列为新生产项目的首选，直到微软正式确认供应链处置完成。[^ref-70][^ref-71]

## 迁移、集成与风险缓解建议

对于已有系统，不建议直接把 Agent framework 侵入所有业务代码。更稳妥的结构是保留现有 API、数据库和业务服务，把 Agent 当作 **orchestration layer**，所有高风险操作依然通过原有服务的权限、审计和事务边界执行。这样未来从 CrewAI 迁到 LangGraph、从 OpenAI SDK 迁到 Pydantic AI，只需更换 orchestration 层而不是重写业务系统。

具体可以采用以下原则：

- **统一 Tool 接口。** 将搜索、数据库、CRM、支付、文件、邮件等能力封装为独立 service/tool contract；Agent framework 只负责调度。优先使用 JSON Schema/OpenAPI/MCP，避免业务函数直接依赖某个框架的 `Tool` 类。OpenAI Agents、Google ADK、Mastra 都已把 MCP 作为重要扩展方式，因此 MCP 是当前降低框架锁定风险最值得采用的接口之一。[^ref-13][^ref-64][^ref-8]
- **把状态放到框架之外。** 用户、订单、审批等 source-of-truth 应保留在数据库；LangGraph checkpoint、Crew memory、Agent session 只存执行状态和上下文。否则换框架时会出现大量 session/memory migration。
- **模型配置独立化。** 维护内部 `model_id → provider/client/limits` 配置层，不把 `"gpt-..."`、`"gemini-..."` 散落在 workflow 代码里。Pydantic AI、Mastra 和 OpenAI Agents 的 provider abstraction 都能支持这种模式。[^ref-57][^ref-11][^ref-30]
- **所有有副作用工具默认 deny。** `DELETE`、付款、发邮件、改权限、shell、浏览器、代码执行必须经过 RBAC、参数校验、限额和必要时人工 approval。不要只依赖“模型不会乱调用”。OpenAI Agents MCP approval、Mastra RBAC/FGA、LangGraph interrupt 都可以作为实现机制。[^ref-13][^ref-63][^ref-9]
- **运行代码必须隔离。** 容器、Firecracker、E2B、Cloud sandbox 等隔离层应与主业务服务器分离，并限制网络、CPU、内存、文件目录和凭证；ADK 和 Pydantic AI 在 2026 年都明显加强了 sandbox 相关能力和安全修复。[^ref-36][^ref-59]
- **把 Eval 当 CI。** 每次改 prompt、模型或 tool schema 时，运行一组固定任务，至少测成功率、tool-call accuracy、token/成本、latency 和危险操作误触发。ADK 已提供 multi-run reliability 指标，Pydantic Evals 可评估最终输出与工具轨迹，LangSmith 支持 offline/online evaluation。[^ref-36][^ref-10][^ref-46]
- **依赖必须 pin。** 生产环境用 lockfile、hash、私有镜像或 artifact proxy，不要在 CI 中裸跑 `pip install package` 或 `npm install latest`。Microsoft Agent Framework 2026-11 的供应链事件就是这一风险的直接例子。[^ref-70][^ref-71]
- **Tracing 默认脱敏。** Agent trace 往往包含 prompt、tool 参数、数据库内容、文件文本和 PII。ADK 文档明确区分“仅 span”与“记录完整 prompt-response”，OpenAI Agents tracing 默认开启，因此正式上线前应把 tracing 数据分类、保留期和访问权限写入安全设计。[^ref-39][^ref-28]

若从现有 CrewAI 迁到 LangGraph，建议先保留每个 Agent 和 Tool，只把 Crew 的 task sequencing 逐步替换为 graph node；若从 AutoGen 迁移，应优先评估 Microsoft Agent Framework 官方 migration guide，但当前 Python 包事件处理完毕前可先冻结 AutoGen 或转向 LangGraph/ADK；若从自研 while-loop Agent 迁移，则 OpenAI Agents SDK 或 Pydantic AI 的成本最低，因为这两者对现有业务结构侵入较小。[^ref-15][^ref-70][^ref-7][^ref-54]

## 可复现检索策略

检索时间窗口设定为 **2025-11-27 至 2026-11-27**。第一轮通过 GitHub/搜索引擎寻找 `agent framework`、`multi-agent`、`agent orchestration`、`AI agents SDK`、`MCP agent framework`、`durable agent workflow`、`agent runtime`、`agent tools memory eval` 等关键词；第二轮仅保留最近 12 个月有 commit 或 release 的仓库，并优先筛选 GitHub stars > 5k、具有官方文档/README、开放源码许可、存在安装示例与 production/deployment 文档的项目。

GitHub 可复现筛选可以使用类似查询：

```text
"agent framework" stars:>5000 pushed:>2025-11-27
"multi agent" stars:>5000 pushed:>2025-11-27
"agent orchestration" language:Python pushed:>2025-11-27
"AI agents" language:TypeScript pushed:>2025-11-27
topic:agents stars:>5000 pushed:>2025-11-27
topic:agentic-ai stars:>5000 pushed:>2025-11-27
```

随后对候选项目逐一检查 GitHub 的 README、Releases、Commits、Issues、Pull Requests、LICENSE 与 CONTRIBUTING，并优先用项目官方文档确认安装、模型、部署、安全和扩展机制。例如 OpenAI Agents SDK 当前 GitHub 快照约 31k stars；Google ADK 约 22.4k；LangGraph 约 45.4k；CrewAI 约 61.2k；Pydantic AI 约 21.4k；Mastra 约 29.8k，且六者在 2026 年 11 月都仍有提交或 release。[^ref-1][^ref-8][^ref-43][^ref-72][^ref-73][^ref-11]

最后再通过 release notes 与 issue 列表验证“README 宣称的能力是否真的稳定”。例如 Google ADK 当前 issue 中仍有 resumable workflow、A2A、MCP、LiteLLM 边缘问题；Mastra 官方明确记录滚动部署可能中断长 streaming run；Pydantic AI 在近期 release 中修复了浏览器 SSRF 类问题；OpenAI Agents SDK issue 中也能看到 MCP approval、session persistence 和 streaming tool-call 等活跃问题。把这些现实限制纳入技术选型，比单看 stars 或 README 更接近真实的生产风险。[^ref-17][^ref-65][^ref-59][^ref-33]

## 导出引用来源

原报告的分组引用已转换为 GitHub 可显示的脚注，保留其关联来源；转换不代表重新核验这些来源。

[^ref-1]: [openai repositories · GitHub](<https://github.com/orgs/openai/repositories>)

[^ref-2]: [Commits · google/adk-python · GitHub](<https://github.com/google/adk-python/commits>)

[^ref-3]: [langchain-ai repositories · GitHub](<https://github.com/orgs/langchain-ai/repositories>)

[^ref-4]: [crewAI · GitHub](<https://github.com/crewAIInc>)

[^ref-5]: [pydantic repositories · GitHub](<https://github.com/orgs/pydantic/repositories>)

[^ref-6]: [Mastra · GitHub](<https://github.com/mastra-ai>)

[^ref-7]: [Agents - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/agents/>)

[^ref-8]: [GitHub - google/adk-python: An open-source, code-first Python toolkit for building, evaluating, and deploying sophisticated AI agents with flexibility and control. · GitHub](<https://github.com/google/adk-python>)

[^ref-9]: [Thinking in LangGraph - Docs by LangChain](<https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph>)

[^ref-10]: [Pydantic AI | Pydantic Docs](<https://pydantic.dev/docs/ai/overview/>)

[^ref-11]: [GitHub - mastra-ai/mastra: Mastra is the modern TypeScript framework for AI-powered applications and agents. · GitHub](<https://github.com/mastra-ai/mastra>)

[^ref-12]: [crewAI/docs/v1.15.2/en/quickstart.mdx at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/docs/v1.15.2/en/quickstart.mdx>)

[^ref-13]: [Model context protocol (MCP) - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/mcp/>)

[^ref-14]: [pydantic-ai/docs/harness/index.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/harness/index.md>)

[^ref-15]: [GitHub - microsoft/autogen: A programming framework for agentic AI · GitHub](<https://github.com/microsoft/autogen>)

[^ref-16]: [Releases · microsoft/autogen · GitHub](<https://github.com/microsoft/autogen/releases>)

[^ref-17]: [Issues · google/adk-python · GitHub](<https://github.com/google/adk-python/issues>)

[^ref-18]: [Pull requests · google/adk-python · GitHub](<https://github.com/google/adk-python/pulls>)

[^ref-19]: [Pull requests · mastra-ai/mastra · GitHub](<https://github.com/mastra-ai/mastra/pulls>)

[^ref-20]: [Issues · mastra-ai/mastra · GitHub](<https://github.com/mastra-ai/mastra/issues>)

[^ref-21]: [google/adk-python – Stars, Activity & Insights | GStars.dev](<https://www.gstars.dev/repo/google/adk-python>)

[^ref-22]: [ai-framework-benchmark/docs/reports/langgraph.md at main · nmvalera/ai-framework-benchmark · GitHub](<https://github.com/nmvalera/ai-framework-benchmark/blob/main/docs/reports/langgraph.md>)

[^ref-23]: [crewAIInc/crewAI — Agents & Frameworks · Top AI Repos](<https://topairepos.com/repos/crewAIInc/crewAI>)

[^ref-24]: [crewAIInc/crewAI contributors and code activity | GitRanks](<https://gitranks.com/repo/crewAIInc/crewAI/contributors>)

[^ref-25]: [pydantic/pydantic-ai – Stars, Activity & Insights | GStars.dev](<https://www.gstars.dev/repo/pydantic/pydantic-ai>)

[^ref-26]: [Mastra: AI Agent Frameworks – Productapp](<https://www.productapp.com/products/mastra-ai-mastra>)

[^ref-27]: [Announcing Mastra 1.0! | Mastra Blog](<https://mastra.ai/blog/announcing-mastra-1>)

[^ref-28]: [Tracing - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/tracing/?trk=public_post_comment-text>)

[^ref-29]: [Models - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/models/>)

[^ref-30]: [Multi provider - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/ref/models/multi_provider/>)

[^ref-31]: [Guardrails - OpenAI Agents SDK](<https://openai.github.io/openai-agents-python/guardrails/>)

[^ref-32]: [Releases · openai/openai-agents-python · GitHub](<https://github.com/openai/openai-agents-python/releases>)

[^ref-33]: [Issues · openai/openai-agents-python · GitHub](<https://github.com/openai/openai-agents-python/issues>)

[^ref-34]: [Pull requests · openai/openai-agents-python · GitHub](<https://github.com/openai/openai-agents-python/pulls>)

[^ref-35]: [Authentication · agents-cli](<https://google.github.io/agents-cli/guide/authentication/>)

[^ref-36]: [Releases · google/adk-python · GitHub](<https://github.com/google/adk-python/releases>)

[^ref-37]: [Deployment · agents-cli](<https://google.github.io/agents-cli/guide/deployment/>)

[^ref-38]: [Esmeralda: governed multi-agent platform blueprint for Google Cloud](<https://google.github.io/esmeralda/>)

[^ref-39]: [Security and trust · agents-cli](<https://google.github.io/agents-cli/guide/security/>)

[^ref-40]: [Learn - Docs by LangChain](<https://docs.langchain.com/oss/python/learn>)

[^ref-41]: [Deep Agents overview - Docs by LangChain](<https://docs.langchain.com/oss/javascript/deepagents/overview>)

[^ref-42]: [LangSmith data plane - Docs by LangChain](<https://docs.langchain.com/langsmith/data-plane>)

[^ref-43]: [GitHub - langchain-ai/langgraph: Build resilient agents. · GitHub](<https://github.com/langchain-ai/langgraph>)

[^ref-44]: [Pull requests · langchain-ai/langgraph · GitHub](<https://github.com/langchain-ai/langgraph/pulls>)

[^ref-45]: [Releases · langchain-ai/langgraph · GitHub](<https://github.com/langchain-ai/langgraph/releases>)

[^ref-46]: [Evaluation types - Docs by LangChain](<https://docs.langchain.com/langsmith/evaluation-types>)

[^ref-47]: [crewAI/docs/index.mdx at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/docs/index.mdx>)

[^ref-48]: [crewAI/docs/v1.10.1/en/introduction.mdx at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/docs/v1.10.1/en/introduction.mdx>)

[^ref-49]: [crewAI/README.md at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/README.md>)

[^ref-50]: [crewAI/README.md at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/README.md?plain=1>)

[^ref-51]: [crewAI/docs/v1.11.0/en/concepts/production-architecture.mdx at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/docs/v1.11.0/en/concepts/production-architecture.mdx>)

[^ref-52]: [crewAI/docs/v1.15.5/en/concepts/flows.mdx at main · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/blob/main/docs/v1.15.5/en/concepts/flows.mdx>)

[^ref-53]: [Releases · crewAIInc/crewAI · GitHub](<https://github.com/crewAIInc/crewAI/releases>)

[^ref-54]: [pydantic-ai/docs/index.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/index.md>)

[^ref-55]: [pydantic-ai/docs/agent.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/agent.md>)

[^ref-56]: [pydantic-ai/README.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/README.md>)

[^ref-57]: [pydantic-ai/docs/models/overview.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/models/overview.md>)

[^ref-58]: [pydantic-ai/docs/capabilities/overview.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/capabilities/overview.md>)

[^ref-59]: [Releases · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/releases>)

[^ref-60]: [Commits · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/commits>)

[^ref-61]: [Get started with Mastra | Mastra Docs](<https://mastra.ai/docs>)

[^ref-62]: [Tools | Agents | Mastra Docs](<https://mastra.ai/docs/agents/tools>)

[^ref-63]: [Built-in MCP server | Server | Mastra Docs](<https://mastra.ai/docs/server/mcp>)

[^ref-64]: [MCP | Connections | Mastra Docs](<https://mastra.ai/docs/connections/mcp>)

[^ref-65]: [Deploy | Mastra platform | Mastra Docs](<https://mastra.ai/docs/mastra-platform/deploy/overview>)

[^ref-66]: [Server | Mastra platform | Mastra Docs](<https://mastra.ai/docs/mastra-platform/deploy/server>)

[^ref-67]: [pydantic-ai/docs/install.md at main · pydantic/pydantic-ai · GitHub](<https://github.com/pydantic/pydantic-ai/blob/main/docs/install.md>)

[^ref-68]: [GitHub - microsoft/agent-framework: A framework for building, orchestrating and deploying AI agents and multi-agent workflows with support for Python and .NET. · GitHub](<https://github.com/microsoft/agent-framework>)

[^ref-69]: [Microsoft Agent Framework Overview | Microsoft Learn](<https://learn.microsoft.com/agent-framework/overview>)

[^ref-70]: [Microsoft Agent Framework repository update | Microsoft Agent Framework](<https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-repository-update/>)

[^ref-71]: [Malicious code in agent-framework (PyPI) · GHSA-764m-3ppc-5m73 · GitHub Advisory Database · GitHub](<https://github.com/advisories/GHSA-764m-3ppc-5m73>)

[^ref-72]: [GitHub - crewAIInc/crewAI: Framework for orchestrating role-playing, autonomous AI agents. By fostering collaborative intelligence, CrewAI empowers agents to work together seamlessly, tackling complex tasks. · GitHub](<https://github.com/crewAIInc/crewAI>)

[^ref-73]: [GitHub - pydantic/pydantic-ai: How Python does AI. Agents, realtime voice, image generation, embeddings. Every model, every interface, typed end to end. · GitHub](<https://github.com/pydantic/pydantic-ai>)
