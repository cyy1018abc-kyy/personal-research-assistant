# research-core

Research Core 的代码侧第一步：把设计文档中已冻结的基础不变量落成可运行、可测试的 TypeScript 工具。对应 docs/design/research-assistant-architecture-v0.2.md §12 工作包 P0（契约冻结）与 P3（锚点与结论关系）中最先可代码化的部分。

## 当前范围

已实现并有测试覆盖：

- 码点 span（§3.3）：`codePointLength` / `sliceByCodePoints` / `validateSpan`。span 一律按 Unicode 码点（左闭右开区间），不用 `String.length` 的 UTF-16 code unit 长度冒充码点长度；契约样本覆盖中文、代理项对（𝄞）、ZWJ emoji 序列、组合字符与孤立代理项。
- 引文 hash（§3.3）：`sha256Hex` 按引文文本的 UTF-8 字节计算；`verifyQuoteAgainstBlock` 先校验 span，再要求 quote 与块切片严格相等（不自动 trim），最后重算 hash 比对，失败 reason 区分 `quote_mismatch` / `hash_mismatch`。
- 锚点跨字段校验（§4.1、附录 A 末段）：`verifyAnchor` 执行 JSON Schema 无法表达的检查——span 范围、quote 等于块切片、quote_sha256 重算一致；失败抛 `ANCHOR_MISMATCH` 并携带 anchor_id、block_id。
- 错误码（§8.3）：11 个错误码常量、retryable 标志（仅 STORAGE_BUSY 允许同幂等身份有界退避重试；RESULT_UNKNOWN 禁止盲目重放）与统一错误类型 `ResearchCoreError`。

明确未实现（不要据此推断 Research Core 已存在）：

- 无数据库、无服务层、无 OpenClaw 插件、无网络调用；运行时零依赖，只使用 `node:crypto` 等内置模块。
- 项目归属与版本链一致性（anchor 的 project_id / source_version_id / parse_revision_id / block_id 是否同链且在获准资料集内）属于服务层与快照封存检查（§10），不在本目录代码范围；`verifyAnchor` 对传入块文本只做确定性文本校验。
- locator 结构、quality_flags 取值等结构校验由权威 JSON Schema（附录 A）与块解析结果管理，`src/types.ts` 只提供类型镜像。

契约关系：`contracts/schemas/`（后续建立）是权威契约，`src/types.ts` 是其代码镜像；当前仓库尚未建立该目录，冻结前以设计文档附录 A 为准。

## 命令

在 research-core/ 目录下执行：

- `npm install` — 安装 devDependencies（仅 typescript 与 @types/node）。
- `npm run typecheck` — `tsc --noEmit`，零错误为通过。
- `npm test` — `node --test "test/**/*.test.ts"`，由 Node 原生类型剥离直接运行 .ts 测试（需要 Node ≥ 23.6；已在 Node v26.5.1 验证，32 个用例全部通过）。不经过 build，dist/ 不参与测试。
- `npm run build` — `tsc` 输出到 dist/；源码中的 `.ts` 相对导入说明符在产物中重写为 `.js`（`rewriteRelativeImportExtensions`）。dist/ 已被仓库 .gitignore 排除。

运行环境说明：源码相对导入使用真实 `.ts` 扩展名（Node 运行 .ts 时不改写导入说明符，必须按真实路径解析）；tsconfig 同时启用 `rewriteRelativeImportExtensions` 保证 tsc 构建产物可用，`erasableSyntaxOnly` 保证源码只含 Node 类型剥离支持的可擦除语法。

## 设计引用

- §3.3 解析块与原文映射：码点 span 规范、quote_sha256 按 UTF-8 字节计算、检查前不自动 trim。
- §4.1 EvidenceAnchor：字段与写入口径（anchor_id 宿主生成、quote_sha256 宿主重算）。
- §4.2 / §4.3：ClaimRevision 字段与 kind / epistemic_status / freshness_status、证据关系、复核方式与结果枚举。
- §8.3 错误语义：11 个错误码、retryable 与允许的下一步。
- §9.1 原文锚点示例：测试的固定样本（引文 14 码点、span [0,14)、已知 hash）。
- §10：跨字段约束由服务执行；附录 A：EvidenceAnchor JSON Schema（附录 A 末段列出 schema 无法表达的跨字段检查）。
