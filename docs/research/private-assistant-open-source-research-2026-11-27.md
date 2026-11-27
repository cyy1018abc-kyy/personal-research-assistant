# 个人 AI 助理本地私有化方案：GitHub 开源项目深度研究

> 公开归档副本 · [文档索引](../README.md)
> 历史研究资料，保留编写时的统计、判断与选型。引用链接用于复查；本次上传未重新核验版本、评级或事件描述。

## Executive summary

截至 **2026 年 11 月 27 日**，如果目标是做一个“真正长期使用的个人 AI 助理”，而不是单纯的聊天机器人，我不建议从单一 Agent Framework 开始，而建议采用“**个人助理运行时 + 独立长期记忆 + 隔离浏览器/电脑执行 + MCP/Skills 扩展层**”的组合架构。公开仓库的最新状态显示，OpenClaw、Hermes Agent、Deep Agents、Letta Code、Mem0、Browser Use 和 Agent Zero 都仍在活跃开发；其中 OpenClaw、Hermes 和 Browser Use 的社区规模尤其大，而 Deep Agents 更接近可嵌入式 Agent Harness，Mem0 则是专门的记忆层。[^ref-1][^ref-2][^ref-3][^ref-4][^ref-5][^ref-6]

**本报告的首选方案是：OpenClaw 作为个人助理主运行时，Mem0 OSS 作为增强型长期语义记忆，Browser Use 作为独立浏览器执行服务；模型默认使用本机 Ollama/LM Studio，仅对高难任务显式允许云模型回退。** OpenClaw 已经把渠道接入、会话、Skills、MCP、Cron、浏览器、沙箱、工具策略和本地记忆整合在一个产品化 Gateway 中；它的状态、记忆和凭据默认保存在用户机器，并支持本地模型服务。[^ref-7][^ref-8][^ref-9][^ref-10] Mem0 则适合补足“跨会话的结构化、向量化、可检索长期记忆”，官方 OSS 支持 Ollama、Hugging Face、pgvector、Qdrant、Weaviate 等本地组件，并有完全本地 Ollama 示例。[^ref-11][^ref-12][^ref-13] Browser Use 可作为独立的“高权限执行域”，支持本地 Chromium 和 OpenAI-compatible 本地模型端点，同时提供 URL 限制、IP 阻断和敏感字段处理机制。[^ref-14][^ref-15]

如果你更重视“**智能体自己学习技能、自己积累经验**”，Hermes Agent 是最值得做 PoC 的第二方案。它把记忆、用户画像、Skills、Cron、MCP、插件、沙箱和持续任务做成了一套统一体系；官方架构文档明确描述了 `HermesCLI.process_input() → AIAgent.run_conversation() → model_tools.handle_function_call()` 的主调用链，以及 Cron 创建独立 Agent 会话的机制。[^ref-16][^ref-17]

如果你的目标不是快速得到一个“个人助理产品”，而是建设一个可深度控制的 Agent 平台，**Deep Agents 是更好的内核**。它基于 LangGraph，核心能力通过 middleware 组合，文件系统、Skills、记忆、Subagents、权限和持久化均可替换；这非常适合后续做企业级扩展，但你需要自行补 UI、账号、Cron、通信渠道和产品层。[^ref-18][^ref-19][^ref-20]

Letta 的判断要特别更新：过去常说的 `letta-ai/letta` 已不再是当前主开发代码库，官方 README 明确说明活跃代码已经迁移到 **`letta-ai/letta-code`**。因此 2026 年的新项目不应基于旧 Letta Server 分支二次开发，而应以 Letta Code 为准。Letta Code 的优势是 MemFS、Git 化记忆、Skills、自我改进、权限、Cron 和 Subagents；但其部分跨机器、Secrets 等能力明确需要 Letta 登录，因此如果要求“严格 air-gapped 完全离线”，要对这些功能做替换或禁用。[^ref-21][^ref-22][^ref-23]

综合评分后，我建议的优先级是：

1. **生产路线：OpenClaw + Mem0 + Browser Use**
2. **实验路线：Hermes Agent 单体方案**
3. **平台化路线：Deep Agents + 自建服务层**
4. **记忆研究路线：Letta Code**
5. **高权限 Linux 工作站路线：Agent Zero**

## 项目比较与维护状态

以下 Star、总 commit 和仓库状态均取自 2026-11-27 GitHub 官方页面/API。GitHub 的匿名 REST/网页接口没有可靠提供“任意仓库过去 365 天精确 commit 总数”的统一字段，因此“最近 12 个月 commit”一栏采用**可核验口径**：仓库创建时间不早于约 12 个月窗口时，以总历史 commit 作为近似；其余仓库不虚构精确数字，而给出“未取得可靠 365 日精确值”，并辅以当前 release 活跃度。OpenClaw 于 2025-11-24 建仓，因此其 132,880 个历史 commit 几乎覆盖完整 12 个月窗口；Letta Code 于 2025-10-25 建仓，其 4,246 个历史 commit 同样高度接近 12 个月活动量。[^ref-1][^ref-5][^ref-24]

| 项目 | GitHub | Stars | 最近 12 个月 commit / 活跃度口径 | License | 可用性 | 私有化 | 长期记忆 | 扩展性 | 安全 |
|---|---|---:|---|---|---:|---:|---:|---:|---:|
| OpenClaw | [openclaw/openclaw](https://github.com/openclaw/openclaw) | 395k | ≈132k 历史 commit；仓库几乎恰好 12 个月；2026-11-25 发布 v2026.11.10 | MIT | 5/5 | 5/5 | 4/5 | 5/5 | 4.5/5 |
| Hermes Agent | [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) | 266.6k | GitHub 历史 77,339；v0.23.3→0.23.4 单窗口就有 1,122 non-merge commits、229 PR | MIT | 4.5/5 | 5/5 | 4.5/5 | 5/5 | 4/5 |
| Deep Agents | [langchain-ai/deepagents](https://github.com/langchain-ai/deepagents) | 31.6k | 历史 4,937；2026-11-26 发布 0.7.42 | MIT | 4/5 | 5/5 | 3.5/5 | 5/5 | 4.5/5 |
| Letta Code | [letta-ai/letta-code](https://github.com/letta-ai/letta-code) | 3.9k | 历史 4,246；11 月几乎每日 release，最新 0.34.71 | Apache-2.0 | 4/5 | 4/5 | 5/5 | 4.5/5 | 4/5 |
| Mem0 OSS | [mem0ai/mem0](https://github.com/mem0ai/mem0) | 69.5k | 历史 2,685；365 日精确值未取得 | Apache-2.0 | 4/5* | 5/5 | 5/5 | 4.5/5 | 4/5 |
| Browser Use | [browser-use/browser-use](https://github.com/browser-use/browser-use) | 122.2k | 历史 11,097；2026-11-12~22 连续发布 1.0.3~1.0.8 | MIT | 4.5/5* | 5/5 | 1/5 | 4.5/5 | 3.5/5 |
| Agent Zero | [agent0ai/agent-zero](https://github.com/agent0ai/agent-zero) | 20k | 历史 3,130；仍持续 release | MIT | 4.5/5 | 5/5 | 4/5 | 4.5/5 | 4/5 |

\* Mem0 是“记忆组件”而不是完整助理；Browser Use 是“执行组件”而不是完整助理，因此可用性评分针对其组件角色。Stars、总历史 commit、license 和最新 release 均来自官方仓库。[^ref-25][^ref-26][^ref-27][^ref-18][^ref-28][^ref-29][^ref-30][^ref-31][^ref-32][^ref-33]

维护活跃度方面，**OpenClaw 和 Hermes 已经进入极高频开发状态**。OpenClaw v2026.11.10 官方 release notes 报告该 release 累积 8,309 commits、7,671 PR、349 contributors；Hermes v0.23.4 单一 release window 报告 1,122 个 non-merge commits 和 229 个 merged PR。[^ref-29][^ref-30] Deep Agents 的发布频率同样非常高，0.7.42 于 2026-11-26 发布；Browser Use 的 1.0.3、1.0.6、1.0.7、1.0.8 则集中在 11 月连续发布，说明 API 仍快速演进，因此官方 README 特别建议生产环境必须固定精确版本，而不要使用 `>=`。[^ref-31][^ref-32][^ref-14]

从许可证角度，OpenClaw、Hermes、Deep Agents、Browser Use、Agent Zero 均为 MIT；Mem0 与 Letta Code 为 Apache-2.0，对商业二次开发都相对友好，但正式商用仍应对第三方依赖和商标条款单独做 SBOM/法律审查。[^ref-34][^ref-27][^ref-18][^ref-25][^ref-35][^ref-26]

## 源码与架构分析

**OpenClaw** 是最完整的“个人助理产品运行时”。它采用 Gateway 为中心的结构，把渠道、Agent、Memory、Skills、MCP、浏览器、Cron 和沙箱策略集中起来；长期记忆的基础形态并不是一个黑盒向量数据库，而是 workspace 中的 `memory/YYYY-MM-DD.md` 与 `MEMORY.md`，可再配置语义检索。Skills 是目录形式的 `SKILL.md`，存在 workspace、project、personal、managed、bundled 等多级优先级，并在会话启动时经过 gating 和 allowlist 后注入。[^ref-36][^ref-37][^ref-38]

```mermaid
flowchart LR
    U[用户 / Telegram / Slack / Web / App]
    G[OpenClaw Gateway]
    A[Agent Runtime]
    M[Markdown Memory + Semantic Search]
    S[Skills]
    T[MCP / Plugins / Built-in Tools]
    C[Cron / Automation]
    B[Browser / Computer]
    X[Docker / SSH / OpenShell Sandbox]
    L[Local LLM / Cloud LLM]

    U --> G --> A
    A <--> M
    A --> S
    A --> T
    A --> C
    A --> B
    T --> X
    B --> X
    A <--> L
```

OpenClaw 的关键源码/文档路径如下。沙箱不是“附加功能”，而是贯穿 browser、filesystem、tool registry 和 workspace 的安全边界；`src/agents/sandbox/context.ts` 会解析会话沙箱上下文并同步允许的 Skills。MCP 则可通过 `mcp.servers` 接入，并受到第二层 sandbox tool policy 控制。[^ref-39][^ref-10][^ref-40]

| 功能 | 路径/调用点 | 作用 |
|---|---|---|
| Skills | `docs/tools/skills.md`；`<workspace>/skills/*/SKILL.md` | Skill 发现、优先级、gating、环境注入 |
| Sandbox | `src/agents/sandbox/context.ts` | workspace、sandbox backend、Skills 同步 |
| MCP | `src/mcp/openclaw-tools-serve-config.ts` | MCP 工具暴露与 Gateway 接入 |
| Memory | `MEMORY.md`、`memory/YYYY-MM-DD.md` | 用户长期/日记忆；语义索引可选 |
| Browser | `extensions/browser/...`、`docs/tools/browser.md` | 浏览器操作和 Chrome MCP |
| Cron | Gateway automation / `cron` tool group | 定时任务、持续工作 |
| Policy | `tools.sandbox.tools.*`、tool groups | 工具 allow/deny 与沙箱二次授权 |

OpenClaw 官方安全模型的一个重要设计点是：**Skills 视为不可信代码**，建议在沙箱环境执行；Skill 安装还有 `security.installPolicy`，第三方下载可验证 SHA-256。其工具策略还明确区分 `group:runtime`、`group:memory`、`group:ui`、`group:automation`、`group:plugins` 等权限组。[^ref-37][^ref-10]

**Hermes Agent** 的代码结构更“Agent-native”：`HermesCLI.process_input()` 进入 `AIAgent.run_conversation()`，循环由模型输出触发 `model_tools.handle_function_call()`，工具则通过 `tools/registry.py` 的中央 registry 注册。官方架构文档称其有 70+ tools、约 28 个 toolsets，terminal backend 可选 local、Docker、SSH、Daytona、Modal、Vercel Sandbox。[^ref-16]

```mermaid
flowchart TD
    CLI[Hermes CLI / Desktop / Channels]
    AG[AIAgent.run_conversation]
    PB[Prompt Builder]
    REG[Tool Registry]
    MEM[MEMORY.md + USER.md + Sessions]
    SK[~/.hermes/skills]
    MCP[MCP + Plugins]
    CRON[Cron Scheduler]
    TERM[Terminal Backend]
    MODEL[Local / Cloud Models]

    CLI --> AG
    PB --> AG
    MEM --> PB
    SK --> PB
    AG <--> MODEL
    AG --> REG
    REG --> MCP
    REG --> TERM
    CRON --> AG
```

Hermes 的长期记忆和 Skills 特别适合个人助理。Skills 全部进入 `~/.hermes/skills/`，采用 progressive disclosure，并兼容 agentskills.io 的开放格式；Agent 可以创建、修改和删除自己的技能。[^ref-41] Profile distribution 又明确区分 distribution-owned 和 user-owned 文件：`memories/`、`sessions/`、`state.db*`、`auth.json`、`.env`、logs、workspace 等用户数据在更新时不会被覆盖。[^ref-42]

| Hermes 路径 | 核心作用 |
|---|---|
| `agent/` | Agent 主循环、上下文和执行 |
| `tools/registry.py` | 工具注册、schema、dispatch |
| `cron/` | scheduler、jobs、持续任务 |
| `providers/` | 云端和本地模型 provider |
| `plugins/` | 插件扩展 |
| `optional-mcps/` | MCP 扩展 |
| `optional-skills/` | 官方附加 Skills |
| `persistence/` | 状态与持久化 |
| `website/docs/developer-guide/architecture.md` | 官方源码架构说明 |

Hermes 的 Cron 已经支持 recurring/one-shot、暂停/恢复、多个 Skills、平台回传、无 LLM script mode 和 webhook 触发。2026 年曾存在 Cron 没初始化 MCP 的 bug，官方 issue 显示已经在 2026-05-07 合并修复，这类 issue 非常适合用来判断成熟度。[^ref-17][^ref-43]

**Deep Agents** 更像一套可编程 Agent Kernel。`create_deep_agent()` 位于 `libs/deepagents/deepagents/graph.py`，负责组装 middleware，然后调用 LangChain `create_agent()`；官方 architecture 文档指出功能被拆到 `subagents.py`、`filesystem.py`、`skills.py`、`memory.py`、`permissions.py`、`summarization.py`。[^ref-19][^ref-44]

```mermaid
flowchart LR
    APP[Your App/API/UI]
    CDA[create_deep_agent]
    MW[Middleware Stack]
    FS[Filesystem Backend]
    SK[SkillsMiddleware]
    MEM[MemoryMiddleware]
    SUB[SubagentsMiddleware]
    PERM[Permissions]
    LG[LangGraph]
    STORE[(Store / Checkpointer)]
    LLM[Local / Cloud LLM]

    APP --> CDA --> MW --> LG
    MW --> FS
    MW --> SK
    MW --> MEM
    MW --> SUB
    MW --> PERM
    LG <--> STORE
    LG <--> LLM
```

Skills 的核心实现位于 `libs/deepagents/deepagents/middleware/skills.py`，会扫描后端包含 `SKILL.md` 的子目录；记忆 middleware 位于 `middleware/memory.py`。虚拟文件系统可以落到内存 StateBackend、本地磁盘、LangGraph Store、CompositeBackend 或自定义 backend，并配置读写权限。[^ref-45][^ref-46][^ref-20] 因此它非常适合把“本地磁盘”和“记忆库”分开，并为不同 subagent 设置不同权限。[^ref-47]

**Letta Code** 的核心设计不是传统 RAG，而是一个“**可编辑的 memory filesystem**”。README 明确包含 MemFS、Skills、Subagents、Crons、Permissions、Hooks 和自我改进机制；memory 可以同步到自定义 Git 仓库。[^ref-22][^ref-48]

```mermaid
flowchart TD
    UI[Letta CLI / App Server / Channels]
    A[Stateful Agent]
    MF[MemFS / Git-backed Context]
    RM[Recall Message Memory]
    SK[Skills]
    SUB[Subagents / Memory Worker]
    MCP[MCP]
    CR[Crons / Heartbeats]
    PERM[Permissions / Hooks / Mods]
    LLM[Model Provider]

    UI --> A
    A <--> MF
    A <--> RM
    A --> SK
    A --> SUB
    A --> MCP
    A --> CR
    PERM --> A
    A <--> LLM
```

关键源码路径包括 `src/agent/`、`src/permissions/`、`src/cron/`、`src/skills/`；官方 `AGENTS.md` 明确标出了这些模块边界。[^ref-49] `src/agent/prompts/letta_root_memfs.md` 说明所有消息会自动进入不可变 recall memory，而 agent 自己的记忆和 Skills 存储在 memory filesystem；memory worker 在私有 Git worktree 编辑，再由 harness 合并，因此天然具备历史和回滚能力。[^ref-23][^ref-50]

**Mem0** 不应该被当成主 Agent，而应作为“personal memory service”。核心类位于 `mem0/memory/main.py`，初始化时通过 `EmbedderFactory`、`VectorStoreFactory`、`LlmFactory` 等 factory 装配 embedding、向量数据库和 LLM；历史记录默认可由 SQLiteManager 管理。[^ref-51]

```mermaid
flowchart LR
    AG[Personal Agent]
    API[Mem0 Memory API]
    EX[Memory Extraction LLM]
    EMB[Embedder]
    VS[(Vector Store)]
    HIST[(History DB)]
    GRAPH[(Optional Graph Memory)]

    AG -->|add/search/update| API
    API --> EX
    API --> EMB
    EMB --> VS
    API --> HIST
    API --> GRAPH
    VS --> API --> AG
```

官方 OSS 默认 Python library 使用 OpenAI LLM/embedding、本地 Qdrant 和 SQLite；self-hosted server 默认使用 Postgres + pgvector，但所有组件都可替换。支持的 vector stores 包括 Qdrant、pgvector、Chroma、Redis、Weaviate、Milvus、Elasticsearch 等，embedder 可以使用 Ollama/Hugging Face。[^ref-11][^ref-12]

**Browser Use** 的核心是 Agent + Browser/BrowserSession + watchdog/event 模型。本地浏览器 watchdog 位于 `browser_use/browser/watchdogs/local_browser_watchdog.py`，响应 BrowserLaunch、BrowserKill、BrowserStop 等事件并管理 Chromium 子进程。[^ref-15]

```mermaid
flowchart LR
    PA[Personal Assistant]
    BU[Browser Use Agent]
    LLM[Local / Cloud Model]
    BS[Browser Session]
    WD[Watchdogs]
    CH[Chromium / CDP]
    NET[Web]

    PA --> BU
    BU <--> LLM
    BU --> BS
    BS --> WD
    WD --> CH --> NET
```

Browser Use 官方特别提醒：`allowed_domains` / `prohibited_domains` 是 guard，而**不是安全 sandbox**；本地 Chromium 的 debugging port 绑定到 127.0.0.1 时，同一台共享主机的其他本地用户仍可能连接，因此生产环境应放进独立容器/VM。[^ref-14]

**Agent Zero** 则是一种替代思路：直接给 Agent 一台完整 Linux workspace，通过 Docker 隔离，包含 terminal、browser、desktop apps、Projects、Skills、MCP 和 scheduled operations。官方推荐 Docker，并明确警告不要随意挂载整个 home directory。[^ref-52][^ref-28] 对“桌面上让 AI 真正做事”非常有吸引力，但其默认能力边界比 OpenClaw 更宽，因此你必须更重视容器隔离和审批。[^ref-52]

## 推荐技术架构与数据设计

推荐的生产形态如下。这里刻意不把所有能力塞进一个进程：**控制平面与高权限执行平面分离**，是个人助理长期运行时最重要的安全设计之一。

```mermaid
flowchart TB
    USER[用户 / Web / Desktop / Telegram]
    GW[OpenClaw Gateway / 127.0.0.1 only]
    AG[Personal Agent Runtime]
    POLICY[Policy & Human Approval]
    SK[Local Skills]
    MCP[MCP Tool Servers]
    CRON[Cron Scheduler]

    MEMAPI[Memory Adapter]
    MEM0[Mem0 OSS]
    PG[(PostgreSQL + pgvector)]
    BK[(Encrypted Backup)]

    BAPI[Browser Worker API]
    BUSE[Browser Use]
    CHROME[Chromium Container]

    OLLAMA[Ollama / LM Studio]
    CLOUD[Optional Cloud Model]

    USER --> GW --> AG
    AG --> POLICY
    POLICY --> SK
    POLICY --> MCP
    POLICY --> CRON
    AG --> MEMAPI --> MEM0 --> PG
    AG --> BAPI --> BUSE --> CHROME
    AG --> OLLAMA
    POLICY -. explicit fallback .-> CLOUD

    PG --> BK
```

MVP 阶段可以先保留 OpenClaw 原生的 Markdown Memory，因为它简单、透明、可 Git/rsync、可人工修复；当跨会话信息量增长后，再把用户事实、偏好、联系人、项目上下文等写入 Mem0。OpenClaw 的原生 memory 文件与 Mem0 不应互相竞争：建议定义 `MEMORY.md` 为**高价值人工可读事实**，Mem0 为**自动提取和检索层**。[^ref-36][^ref-51]

向量数据库选型上，我建议生产环境采用 **PostgreSQL + pgvector**，而不是 FAISS。原因不是 FAISS 性能不好，而是个人助理需要事务、删除、备份、用户隔离、审计、metadata 查询和恢复；Mem0 官方 self-hosted server 本身也将 Postgres + pgvector 作为默认持久化方案。[^ref-11] FAISS 更适合单机实验或只读知识库；Weaviate 适合超大规模和专门的向量检索服务，但个人助理阶段增加了运维复杂度。Mem0 官方同时支持 pgvector 与 Weaviate。[^ref-12]

建议的数据分层如下：

| 数据 | 存储 | 备份 |
|---|---|---|
| OpenClaw `MEMORY.md` / daily memory | 本地文件 | Restic/Borg 加密快照 + Git 可选 |
| Mem0 memories | PostgreSQL | `pg_dump` + WAL/快照 |
| embeddings | pgvector | 随 PostgreSQL 备份 |
| RAG 原始文档 | 加密文件目录 | 增量文件备份 |
| Skills | Git repo / local FS | Git + signed tags |
| MCP config | 配置目录 | 加密配置备份 |
| 浏览器 cookie/session | 独立 encrypted volume | 默认不备份；必要时单独加密 |
| Agent logs/audit | append-only JSONL / Loki | 30–90 天滚动 |
| Secrets | OS keychain / secret file | 不进入普通备份，单独密钥托管 |

对个人信息需要设置可导出的标准格式，例如 `memories.jsonl`、`skills.tar.zst`、`documents/`、`audit.jsonl`；用户执行“删除我关于 X 的记忆”时，应同时删除 Markdown、Mem0 vector/metadata、缓存和备份生命周期中的对应数据，而不是只从 UI 隐藏。Mem0 本身提供 add/search/update/delete 等记忆管理路径，OpenClaw 的文件型 memory 则允许人工审阅。[^ref-51][^ref-36]

## 本地部署教程与硬件配置

### 混合模式：数据本地，模型可选云端

我建议第一阶段用混合模式，因为可以先验证产品功能，再决定是否投入本地 GPU。OpenClaw 官方安装器支持 macOS、Linux、Windows/WSL2；当前 README 要求受支持的 Node 24/26 版本，也可以让安装器自动准备运行时。[^ref-7]

```bash
# OpenClaw
curl -fsSL https://openclaw.ai/install.sh | bash

# 检查
openclaw doctor
openclaw configure

# 如需源码二次开发
git clone https://github.com/openclaw/openclaw.git
cd openclaw
pnpm install
pnpm build
pnpm ui:build
```

源码构建命令与官方 README 一致。[^ref-34]

Mem0 建议独立 Python venv：

```bash
python3 -m venv .venv
source .venv/bin/activate

pip install mem0ai psycopg[binary] pgvector
```

官方要求 Python 3.10+，Mem0 OSS 可以通过 `Memory.from_config()` 替换 LLM、embedding 和 vector store。[^ref-12]

PostgreSQL 可以采用本地 Docker：

```yaml
services:
  postgres:
    image: pgvector/pgvector:pg17
    restart: unless-stopped
    environment:
      POSTGRES_DB: assistant
      POSTGRES_USER: assistant
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes:
      - ./data/postgres:/var/lib/postgresql/data
    ports:
      - "127.0.0.1:5432:5432"
```

生产部署不应把 PostgreSQL 暴露到 `0.0.0.0`；只让 memory service 访问即可。

Browser Use 建议固定版本，因为项目官方明确警告快速 release 可能产生破坏性变化。2026-11-22 的最新稳定版是 1.0.8。[^ref-32][^ref-14]

```bash
python3 -m venv browser-env
source browser-env/bin/activate

pip install "browser-use==1.0.8"

# Chromium / Playwright 依赖按 Browser Use 当前安装文档准备
```

一个最简浏览器 worker 可以这样封装：

```python
from browser_use import Agent, Browser, ChatOpenAI

async def run_browser_task(task: str):
    browser = Browser(
        "chromium",
        allowed_domains=[
            "github.com",
            "*.github.com",
        ],
    )

    llm = ChatOpenAI(
        model="your-model",
        api_key="local-or-cloud-key",
        # base_url can point to an OpenAI-compatible local server
    )

    agent = Agent(
        task=task,
        browser=browser,
        llm=llm,
    )

    return await agent.run()
```

Browser Use 官方 README 明确支持 `Browser("chromium")` 和 OpenAI-compatible `base_url`，也支持 domain restrictions。[^ref-14]

环境变量建议至少分成三类，不要把 secrets 写进 Skill：

```dotenv
# database
POSTGRES_PASSWORD=CHANGE_ME
DATABASE_URL=postgresql://assistant:CHANGE_ME@127.0.0.1:5432/assistant

# optional cloud fallback
OPENAI_API_KEY=
ANTHROPIC_API_KEY=

# local model
OLLAMA_BASE_URL=http://127.0.0.1:11434

# security defaults
ALLOW_CLOUD_MODEL=false
ALLOW_EXTERNAL_BROWSER=false
REQUIRE_APPROVAL_FOR_MUTATION=true
```

OpenClaw 官方特别指出，Skill 的环境变量注入与 sandbox 环境是两个不同作用域；在 Docker sandbox 中需要单独传入 secrets，而 Docker daemon 用户可能查看容器 metadata，因此更敏感的 secret 应通过 secret file 或其他方式挂载。[^ref-38]

### 完全离线模式

完全离线推荐 **Ollama + OpenClaw + Mem0 + PostgreSQL/pgvector + Browser Use**。OpenClaw 的 memory configure 已支持 Ollama 和 LM Studio embedding，官方示例提到 `bge-m3`、`nomic-embed-text` 等 Ollama embedding 模型。[^ref-9] Mem0 官方则明确提供“LLM 与 embedding 都使用 Ollama”的完全本地 companion 示例。[^ref-13]

```bash
# 安装并启动 Ollama 后
ollama pull qwen3:30b
ollama pull nomic-embed-text

ollama serve
```

模型名称应根据你实际 Ollama registry 中可用的模型替换；上面是部署模板，不应理解为本报告对某一特定模型效果做过实测。

Mem0 可按照官方 local companion 模式配置：

```python
from mem0 import Memory

config = {
    "llm": {
        "provider": "ollama",
        "config": {
            "model": "qwen3:30b",
            "ollama_base_url": "http://127.0.0.1:11434"
        }
    },
    "embedder": {
        "provider": "ollama",
        "config": {
            "model": "nomic-embed-text",
            "ollama_base_url": "http://127.0.0.1:11434"
        }
    },
    "vector_store": {
        "provider": "pgvector",
        "config": {
            "dbname": "assistant",
            "user": "assistant",
            "password": "CHANGE_ME",
            "host": "127.0.0.1",
            "port": 5432,
            "collection_name": "personal_memory"
        }
    }
}

memory = Memory.from_config(config)
```

Mem0 的 provider 和 pgvector 配置能力由官方 OSS configuration 文档确认；具体字段仍应在你锁定 Mem0 版本后以该版本 schema 为准。[^ref-12]

网络策略建议：

| 服务 | 监听 | 是否允许公网 |
|---|---|---|
| OpenClaw Gateway | `127.0.0.1` 或 LAN VPN | 否 |
| Ollama | `127.0.0.1:11434` | 否 |
| PostgreSQL | `127.0.0.1:5432` | 否 |
| Browser worker | Unix socket / localhost | 否 |
| Prometheus | localhost / 管理 VLAN | 否 |
| Web UI | localhost / Tailscale/VPN | 不直接开放公网 |

OpenClaw Docker 文档同样提示公网/VPS 部署必须额外检查防火墙和 Docker `DOCKER-USER` 链。[^ref-53]

硬件可以按三个档次规划。下面是工程建议而非项目官方硬件基准测试。

| 档位 | CPU | RAM | GPU | 存储 | 适用 |
|---|---|---:|---|---:|---|
| 最低 | 6–8 核 | 16 GB | 无 / Apple Silicon | 100 GB SSD | 云模型为主、本地 embedding |
| 推荐 | 12–16 核 | 64 GB | 24 GB VRAM | 1 TB NVMe | 14B–32B 量化模型、本地 Browser |
| 高配置 | 24+ 核 | 128 GB | 48–96 GB VRAM | 2–4 TB NVMe | 较大模型、多 Agent、并发 Browser |

如果机器没有 GPU，也可以实现**完全本地**，但模型响应延迟会明显增加；更合理的是将本地小模型负责分类、记忆提取和普通问答，高复杂任务经过人工同意后才启用云模型。这与 OpenClaw 的模型可替换设计相符，其 README 明确将 Claude、Codex 和 local models 视为可交换的 agent/model backends。[^ref-7]

## 二次开发示例

第一个建议改造是 **为 OpenClaw 增加 Mem0 Memory Adapter**。不要直接修改 OpenClaw 核心 memory 文件逻辑，而是在 Agent/tool 层加入一个独立 adapter，使其可以随时禁用或切换。OpenClaw 本身已经把插件/MCP 作为扩展机制，因此把 Mem0 做成 MCP server 或 plugin 比直接 fork 核心更加容易升级。[^ref-8][^ref-10]

建议新增路径：

```text
extensions/
  personal-memory/
    src/
      index.ts
      mem0-client.ts
      policy.ts
    skills/
      personal-memory/
        SKILL.md
```

接口可以保持很小：

```ts
export interface PersonalMemory {
  remember(
    userId: string,
    text: string,
    metadata?: Record<string, unknown>
  ): Promise<void>;

  recall(
    userId: string,
    query: string,
    limit?: number
  ): Promise<Array<{
    text: string;
    score: number;
    metadata?: Record<string, unknown>;
  }>>;

  forget(userId: string, memoryId: string): Promise<void>;
}
```

Agent 收到消息后的逻辑建议是：

```text
User message
   ↓
OpenClaw session
   ↓
Mem0 recall(query, user_id)
   ↓
只注入 Top-K 高相关事实
   ↓
LLM / tools
   ↓
产生候选长期记忆
   ↓
Policy filter
   ↓
Mem0 add()
```

这里的关键不是“每条聊天都存”，而是增加 `MemoryPolicy`：密码、银行卡、一次性验证码、健康隐私等默认禁止自动记忆；地址、偏好、关系、项目上下文则需要用户可见的保留策略。Mem0 的 `Memory` 实现已经把 extraction、embedding、vector store 和 history 封装在主类中，因此 Adapter 不需要自己实现向量算法。[^ref-51]

测试至少包括：

```bash
pytest tests/memory/test_mem0_adapter.py

# integration
pytest tests/integration/test_memory_roundtrip.py

# 删除验证
pytest tests/integration/test_memory_forget.py
```

验收测试必须验证四件事：新会话能够召回、不同用户完全隔离、执行 forget 后无法召回、关闭网络后本地 Ollama/pgvector 仍可运行。

第二个改造是 **将 Browser Use 作为独立 Browser Worker，而不是给主 Agent 直接浏览器权限**。原因是 Browser Use 官方说明 domain restrictions 并不是 sandbox，而且 CDP debugging port 在共享机器上构成潜在攻击面。[^ref-14]

建议路径：

```text
services/
  browser-worker/
    app.py
    policy.py
    browser_runner.py
    Dockerfile
    requirements.lock
```

策略层：

```python
from urllib.parse import urlparse

ALLOWED = {
    "github.com",
    "docs.python.org",
}

DENIED_ACTIONS = {
    "download_executable",
    "upload_private_file",
    "submit_payment",
}

def approve_navigation(url: str) -> bool:
    host = urlparse(url).hostname or ""
    return host in ALLOWED or any(host.endswith("." + x) for x in ALLOWED)
```

危险操作不要依赖 Prompt，应该由宿主程序做 deterministic approval：

```python
async def before_action(action):
    if action.kind in {
        "submit_form",
        "upload_file",
        "purchase",
        "send_message",
        "delete",
    }:
        return await human_approval(action)

    return True
```

测试则使用本地测试网站，不能直接用真实金融账户：

```bash
pytest tests/browser/test_domain_allowlist.py
pytest tests/browser/test_secret_redaction.py
pytest tests/browser/test_human_approval.py
pytest tests/browser/test_container_escape.py
```

Browser Use 自带 sensitive-data masking，但官方同时明确指出模型写出的 Python、截图或 JS 读取仍可能泄露数据，因此它只能作为辅助保护，不能替代进程/容器隔离。[^ref-14]

## 实施路线、安全与运维

建议的实施节奏是 **MVP 4–6 周、Beta 6–10 周、生产化再 6–8 周**。这是基于一个 2–4 人软件团队、复用开源组件的工程估算，而不是这些项目官方承诺。

| 阶段 | 时间 | 人力 | 交付 | 验收标准 |
|---|---:|---:|---|---|
| MVP | 4–6 周 | 2 人 | OpenClaw、本地/云模型切换、原生 Memory、3–5 Skills、Browser sandbox | 100 条回归任务 ≥90% 可执行；所有服务仅 localhost |
| Beta | 6–10 周 | 3 人 | Mem0、pgvector、Cron、MCP、审批 UI、审计日志 | 跨会话记忆、删除、备份恢复全部通过；危险动作 100% 触发审批 |
| Production | 6–8 周 | 3–4 人 | RBAC、完整 sandbox、监控、升级/回滚、加密备份 | 灾备恢复演练通过；无 secret 进入 Prompt/log；版本可一键 rollback |

MVP 不应一开始就引入 Letta + Mem0 + OpenClaw 三套记忆。**一个主 runtime + 一个 memory backend** 足够。先用 OpenClaw 原生 Markdown memory，等记忆规模和召回需求明确后再加 Mem0。Letta 更适合作为独立实验分支，因为 Letta Code 自己已经把 memory filesystem、recall memory、skills 和 subagents 深度集成，再外接 Mem0 很可能产生双重事实源。[^ref-23][^ref-22]

安全策略建议采用四层边界。第一层是**OS/容器边界**：浏览器、代码执行、文档解析服务分别运行在非 root 容器，不挂载整个 `$HOME`。Agent Zero 官方也明确推荐这种做法，并警告不要随意给 Agent 全主目录。[^ref-28] 第二层是**工具 allowlist**：只开放具体工具，不允许“任意 shell + 任意 filesystem + 任意 MCP”组合；OpenClaw 已有独立 tool policy 和 sandbox tool policy，适合直接利用。[^ref-10] 第三层是**凭据最小化**：不同 MCP server 使用独立 token，browser 和 agent 不共享完整 credential store。OpenClaw 官方也建议对 per-agent MCP isolation 组合使用 Skill allowlist、sandbox/OS-user isolation 和严格 host exec policy。[^ref-38] 第四层是**人工审批**。

下列动作应默认强制人工确认：发送邮件/消息、付款或下单、删除云端/本地数据、修改账户权限、安装可执行程序、提交外部表单、上传本地文件、Git push 到受保护分支、SSH 到生产机器、调用涉及资金或隐私的 MCP 工具。审批必须由宿主应用控制，而不能通过“系统提示告诉模型先问我”来实现。

日志建议拆成两类：普通 conversation log 可由用户配置保留期；security audit log 采用 append-only 事件，例如：

```json
{
  "timestamp": "2026-11-27T20:30:00Z",
  "session_id": "abc",
  "agent": "personal",
  "tool": "browser.submit_form",
  "risk": "high",
  "decision": "human_approved",
  "target": "example.com",
  "arguments_hash": "sha256:..."
}
```

日志不得保存密码、cookie、API key、完整 Prompt 中的敏感数据。

监控建议至少提供 Prometheus metrics：

```text
agent_turn_total
agent_turn_latency_seconds
tool_call_total
tool_call_failure_total
human_approval_total
memory_recall_latency_seconds
memory_write_total
browser_task_total
browser_task_failure_total
llm_tokens_total
llm_cost_total
cron_execution_total
```

如果允许联网，可以在应用层接入 Langfuse；如果要求完全离线，则自行托管 Langfuse 或只使用 OpenTelemetry + Prometheus/Grafana。Deep Agents 本身对 tracing/evaluation 有一等支持，并可接 LangSmith；这也是它适合作为平台内核的原因之一。[^ref-18]

常见故障排查顺序建议固定下来：

```bash
# OpenClaw
openclaw doctor

# 查看本地模型
curl http://127.0.0.1:11434/api/tags

# PostgreSQL
pg_isready -h 127.0.0.1 -p 5432

# 容器
docker ps
docker logs <container>

# 检查磁盘
df -h

# 检查监听端口
ss -lntp
```

如果 Browser Worker 无法启动，先验证 Chromium/Playwright 依赖和容器权限；如果本地模型连接失败，要注意 Docker 容器中的 `127.0.0.1` 指向容器本身而不是宿主机，这一点 Agent Zero 官方安装文档也特别提醒。[^ref-54] 如果 Skills 在 sandbox 中无法拿到 API key，则检查 sandbox 的 env/secret mount，而不是 OpenClaw 主进程的 env。[^ref-38] 如果 Cron 能运行但看不到 MCP，应首先确认使用的项目版本，因为 Hermes 就曾出现过 Cron 初始化时没有调用 MCP discovery 的真实 bug，并已在 2026 年修复。[^ref-43]

备份策略建议采用“**3-2-1 + 加密**”：本机数据库每日快照、另一块物理磁盘或 NAS 增量备份、再保留一份离线/异地加密备份；PostgreSQL 每日逻辑 `pg_dump`，同时保留数据库 volume snapshot 或 WAL；Skills 和配置使用 Git；浏览器 cookies 默认不进入普通备份。恢复演练至少每季度一次，并验证 memory、document、Skills 和 secrets 的恢复是相互独立的。

本报告中**未实测**的内容包括：没有在当前环境实际 clone、build 和运行上述七个项目；没有针对具体 GPU 做 tokens/sec benchmark；没有进行 Browser Use/OpenClaw 的渗透测试；没有逐个检查所有第三方依赖许可证；也没有对不同本地 LLM 在真实个人助理任务上的准确率做统一 benchmark。GitHub 当前匿名接口也未提供所有仓库统一、可靠的过去 365 天精确 commit 总数，因此表格没有用不可靠估算冒充精确数据。所有版本、Stars、release、架构和源码路径判断均尽量采用各项目官方 GitHub 仓库、README、源码、release notes、issue 和官方文档，截至 **2026-11-27**。[^ref-55][^ref-27][^ref-18][^ref-24][^ref-26][^ref-25][^ref-28]

从实施角度看，**最值得落地的第一版不是一个“超级自治 Agent”，而是一个权限收敛、记忆透明、工具可审计、可以逐步开放能力的个人助理**。OpenClaw 已经提供了最完整的产品外壳，Mem0 补足长期语义记忆，Browser Use 承担隔离后的网页行动能力；当未来需要复杂多 Agent 调度、更多自定义 Agent runtime 时，再把 Deep Agents 引入作为内部任务执行器，会比一开始重写整个助理平台风险更低。[^ref-8][^ref-11][^ref-14][^ref-19]

## 导出引用来源

原报告的分组引用已转换为 GitHub 可显示的脚注，保留其关联来源；转换不代表重新核验这些来源。

[^ref-1]: [GitHub API](<https://api.github.com/repos/openclaw/openclaw>)

[^ref-2]: [GitHub API](<https://api.github.com/repos/NousResearch/hermes-agent>)

[^ref-3]: [GitHub API](<https://api.github.com/repos/langchain-ai/deepagents>)

[^ref-4]: [GitHub API](<https://api.github.com/repos/mem0ai/mem0>)

[^ref-5]: [GitHub API](<https://api.github.com/repos/letta-ai/letta-code>)

[^ref-6]: [GitHub API](<https://api.github.com/repos/browser-use/browser-use>)

[^ref-7]: [openclaw/README.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/README.md>)

[^ref-8]: [openclaw/docs/index.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/index.md>)

[^ref-9]: [openclaw/docs/cli/configure.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/cli/configure.md>)

[^ref-10]: [openclaw/docs/gateway/sandbox-vs-tool-policy-vs-elevated.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/gateway/sandbox-vs-tool-policy-vs-elevated.md>)

[^ref-11]: [mem0/docs/open-source/overview.mdx at main · mem0ai/mem0 · GitHub](<https://github.com/mem0ai/mem0/blob/main/docs/open-source/overview.mdx>)

[^ref-12]: [mem0/docs/open-source/configuration.mdx at main · mem0ai/mem0 · GitHub](<https://github.com/mem0ai/mem0/blob/main/docs/open-source/configuration.mdx>)

[^ref-13]: [mem0/docs/cookbooks/companions/local-companion-ollama.mdx at main · mem0ai/mem0 · GitHub](<https://github.com/mem0ai/mem0/blob/main/docs/cookbooks/companions/local-companion-ollama.mdx>)

[^ref-14]: [browser-use/README.md at main · browser-use/browser-use · GitHub](<https://github.com/browser-use/browser-use/blob/main/README.md>)

[^ref-15]: [browser-use/browser_use/browser/watchdogs/local_browser_watchdog.py at main · browser-use/browser-use · GitHub](<https://github.com/browser-use/browser-use/blob/main/browser_use/browser/watchdogs/local_browser_watchdog.py>)

[^ref-16]: [hermes-agent/website/docs/developer-guide/architecture.md at main · NousResearch/hermes-agent · GitHub](<https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/architecture.md>)

[^ref-17]: [hermes-agent/website/docs/user-guide/features/cron.md at main · NousResearch/hermes-agent · GitHub](<https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/cron.md>)

[^ref-18]: [GitHub - langchain-ai/deepagents: The batteries-included agent harness. · GitHub](<https://github.com/langchain-ai/deepagents>)

[^ref-19]: [deepagents/libs/ARCHITECTURE.md at main · langchain-ai/deepagents · GitHub](<https://github.com/langchain-ai/deepagents/blob/main/libs/ARCHITECTURE.md>)

[^ref-20]: [docs/src/oss/deepagents/overview.mdx at main · langchain-ai/docs · GitHub](<https://github.com/langchain-ai/docs/blob/main/src/oss/deepagents/overview.mdx>)

[^ref-21]: [GitHub - letta-ai/letta: Platform for stateful agents: AI with advanced memory that can learn and self-improve over time. · GitHub](<https://github.com/letta-ai/letta>)

[^ref-22]: [letta-code/README.md at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/README.md>)

[^ref-23]: [letta-code/src/agent/prompts/letta_root_memfs.md at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta_root_memfs.md>)

[^ref-24]: [GitHub - letta-ai/letta-code: Agents that self-improve with experience · GitHub](<https://github.com/letta-ai/letta-code>)

[^ref-25]: [GitHub - browser-use/browser-use: Open-source Python library for AI browser agents, plus Browser Use Cloud: stealth browsers and a hosted agent API. · GitHub](<https://github.com/browser-use/browser-use>)

[^ref-26]: [GitHub - mem0ai/mem0: The Memory Layer for AI Agents - Drop-in memory infrastructure for AI agents and apps. Context that persists. Built for production. · GitHub](<https://github.com/mem0ai/mem0>)

[^ref-27]: [GitHub - NousResearch/hermes-agent: The agent that grows with you · GitHub](<https://github.com/NousResearch/hermes-agent>)

[^ref-28]: [GitHub - agent0ai/agent-zero: Agent Zero AI framework · GitHub](<https://github.com/agent0ai/agent-zero>)

[^ref-29]: [Releases · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/releases/>)

[^ref-30]: [Releases · NousResearch/hermes-agent · GitHub](<https://github.com/nousresearch/hermes-agent/releases>)

[^ref-31]: [Releases · langchain-ai/deepagents · GitHub](<https://github.com/langchain-ai/deepagents/releases>)

[^ref-32]: [Releases · browser-use/browser-use · GitHub](<https://github.com/browser-use/browser-use/releases>)

[^ref-33]: [Releases · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/releases>)

[^ref-34]: [GitHub - openclaw/openclaw: The AI that really does things. Any OS. Any Platform. The lobster way. 🦞 · GitHub](<https://github.com/openclaw/openclaw?embed=0>)

[^ref-35]: [letta-code/LICENSE at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/LICENSE>)

[^ref-36]: [openclaw/docs/help/faq/sandboxing-and-memory.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/help/faq/sandboxing-and-memory.md>)

[^ref-37]: [openclaw/docs/tools/skills.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/tools/skills.md>)

[^ref-38]: [openclaw/docs/tools/skills-config.md at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/docs/tools/skills-config.md>)

[^ref-39]: [openclaw/src/agents/sandbox/context.ts at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/src/agents/sandbox/context.ts>)

[^ref-40]: [openclaw/src/mcp/openclaw-tools-serve-config.ts at main · openclaw/openclaw · GitHub](<https://github.com/openclaw/openclaw/blob/main/src/mcp/openclaw-tools-serve-config.ts>)

[^ref-41]: [hermes-agent/website/docs/user-guide/features/skills.md at main · NousResearch/hermes-agent · GitHub](<https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/skills.md>)

[^ref-42]: [hermes-agent/website/docs/user-guide/profile-distributions.md at main · NousResearch/hermes-agent · GitHub](<https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/profile-distributions.md>)

[^ref-43]: [Cron jobs cannot use skills, plugins, and MCP servers · Issue #4219 · NousResearch/hermes-agent · GitHub](<https://github.com/NousResearch/hermes-agent/issues/4219>)

[^ref-44]: [deepagents/libs/deepagents/deepagents/graph.py at main · langchain-ai/deepagents · GitHub](<https://github.com/langchain-ai/deepagents/blob/main/libs/deepagents/deepagents/graph.py>)

[^ref-45]: [deepagents/libs/deepagents/deepagents/middleware/skills.py at main · langchain-ai/deepagents · GitHub](<https://github.com/langchain-ai/deepagents/blob/main/libs/deepagents/deepagents/middleware/skills.py>)

[^ref-46]: [deepagents/libs/deepagents/deepagents/middleware/memory.py at main · langchain-ai/deepagents · GitHub](<https://github.com/langchain-ai/deepagents/blob/main/libs/deepagents/deepagents/middleware/memory.py>)

[^ref-47]: [docs/src/oss/deepagents/subagents.mdx at main · langchain-ai/docs · GitHub](<https://github.com/langchain-ai/docs/blob/main/src/oss/deepagents/subagents.mdx>)

[^ref-48]: [letta-code/src/skills/builtin/syncing-memory-filesystem/SKILL.md at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/src/skills/builtin/syncing-memory-filesystem/SKILL.md>)

[^ref-49]: [letta-code/AGENTS.md at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/AGENTS.md>)

[^ref-50]: [letta-code/src/agent/subagents/builtin/memory.md at main · letta-ai/letta-code · GitHub](<https://github.com/letta-ai/letta-code/blob/main/src/agent/subagents/builtin/memory.md>)

[^ref-51]: [mem0/mem0/memory/main.py at main · mem0ai/mem0 · GitHub](<https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py>)

[^ref-52]: [agent-zero/README.md at main · agent0ai/agent-zero · GitHub](<https://github.com/agent0ai/agent-zero/blob/main/README.md>)

[^ref-53]: [docs/docs/install/docker.md at main · openclaw/docs · GitHub](<https://github.com/openclaw/docs/blob/main/docs/install/docker.md>)

[^ref-54]: [agent-zero/docs/setup/installation.md at main · agent0ai/agent-zero · GitHub](<https://github.com/agent0ai/agent-zero/blob/main/docs/setup/installation.md>)

[^ref-55]: [GitHub - openclaw/openclaw: The AI that really does things. Any OS. Any Platform. The lobster way. 🦞 · GitHub](<https://github.com/openclaw/openclaw>)
