# research-core

Research Core 的代码骨架：把设计文档中已冻结的基础不变量落成可运行、可测试的 TypeScript 工具与服务层基础。对应 docs/design/research-assistant-architecture-v0.2.md §12 工作包 P0（契约冻结）、P2（资料版本与解析）、P3（锚点与结论关系）、P4（研究快照与报告）的可代码化部分。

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

## 存储与资料层（P2）

对应 v0.2 §12 工作包 P2 的存储侧：SQLite 存储基础设施（`src/storage.ts`）、全量对象字典 DDL（`src/schema.ts`）、内容对象库（`src/content.ts`）与资料摄入服务（`src/sources.ts`）。本节范围使上文“明确未实现”中的“无数据库、无服务层”在本层职责内不再成立；业务服务仍以本目录实现的边界为准。

### 用法

```ts
import { openDatabase, withTransaction } from './src/storage.ts';
import { initializeSchema } from './src/schema.ts';
import { createProject, createCorpus, ingestSource } from './src/sources.ts';
import { readContentObject, listVisibleContentObjects } from './src/content.ts';
import { sha256Hex } from './src/hash.ts';

const db = openDatabase('data/research.db'); // WAL + busy_timeout(2000) + foreign_keys=ON，全部 PRAGMA 回读核验
await initializeSchema(db);                  // 幂等 DDL；schema_meta 记录 schema_version = '1'

const project = createProject(db, {});       // project_id 宿主生成（prj_*）
await createCorpus(db, { project_id: project.project_id, name: '默认资料集' });

// 模型调用、网页获取和解析发生在写事务之外；本服务只登记宿主校验后的结果包（§7.4）。
const result = await ingestSource(db, 'data/objects', {
  project_id: project.project_id,
  canonical_uri: 'https://example.com/docs/v2.1', // 已按 §3.1 归一化；本服务按字面登记
  bytes: new TextEncoder().encode('# 标题\n\n正文内容。'),
  media_type: 'text/markdown',
  parser_build: 'parse-worker@1',
  normalizer_version: 'norm@1',
  config_hash: sha256Hex('config'),
  quality: 0.9,                              // 低于 min_quality（默认 0.5）整体拒绝：PARSE_QUALITY_LOW
  blocks: [
    { ordinal: 0, block_type: 'heading', text: '标题', locator: { kind: 'text_block', block_ordinal: 0 } },
    { ordinal: 1, block_type: 'paragraph', text: '正文内容。', locator: { kind: 'text_block', block_ordinal: 1 } },
  ],
});
// result = { source_id, acquisition_id, source_version_id, parse_revision_id, object_id,
//            block_ids, quality, reused: { content_object, source, source_version, parse_revision } }

const bytes = readContentObject(db, 'data/objects', project.project_id, result.object_id);
const visible = listVisibleContentObjects(db, project.project_id);
```

### 已实现的不变量

- A01（同一内容重复导入）：新 Acquisition 行总是创建；ContentObject 按 (project_id, sha256) 复用，SourceVersion 按 (source_id, object_id) 复用，不重复产生内容版本（D02）。
- A02（同 URI 正文改变）：Source 按 (project_id, canonical_uri) 复用，新字节建立新 SourceVersion（version_label 递增）；旧版本行与旧块不动，旧报告不改绑（§7.1）。
- A03（同内容新解析器重解析）：按 (source_version_id, parser_build, normalizer_version, config_hash) 找/建 ParseRevision；不同解析配置产生新修订与新块，旧块与旧锚点不动（D01）。
- 组合键（§10）：项目范围表一律组合主键 (project_id, <entity>_id) 与组合外键，防止“单个 ID 存在但归属错误”；EvidenceAnchor 通过与父表唯一键同链的两条组合外键，把 版本→解析→块 的同链性下沉到数据库层。
- 不可变触发器：DocumentBlock 的 text/text_sha256/locator/block_type、EvidenceAnchor 的全部引用与引文列、ClaimRevision 的 statement/kind/scope、ParseRevision 的 parser_build/normalizer_version/config_hash —— BEFORE UPDATE RAISE(ABORT)，修正一律走新修订（§3.1、§4.2）。
- 临时对象（A21、§7.4）：putContentObject 先写临时文件并原子改名，登记 state='temporary'，复核 hash 与大小后 markVisible；temporary 行不可见（listVisibleContentObjects 不返回、readContentObject 拒绝），崩溃遗留的 *.tmp 文件由 cleanupTempObjects 按 mtime 清理，且永不触碰正式对象文件。
- 连接与事务（§7.4/T1/T2）：openDatabase 对 journal_mode/busy_timeout/foreign_keys 全部回读核验（SQLite 不因 schema 声明外键就自动保证本连接执行它）；写入只用 withTransaction 短事务（BEGIN IMMEDIATE），SQLITE_BUSY 按有界指数退避重试 3 次，超限抛 STORAGE_BUSY（retryable=true）。
- 质量门槛（§8.3）：PARSE_QUALITY_LOW 在任何写入之前整体拒绝，不产生半登记状态；retryable=false（允许的下一步是换解析方式或标注缺口）。
- ID 与 hash 一律宿主/服务生成：`crypto.randomUUID` 加前缀（prj_/cor_/src_/acq_/obj_/sv_/parse_/block_），text_sha256 由服务按 `sha256Hex(text)` 计算，不接受调用方给定值。

### 运行时要求

- 使用 Node 内置 `node:sqlite`（`DatabaseSync`/`StatementSync`，自 v22.5 可用），运行时零新依赖；已在 Node v26.5.1 验证，与 package.json engines（Node ≥ 23.6）一致。
- 数据库文件须位于支持 WAL 的本地文件系统；openDatabase 回读失败会拒绝该连接（环境问题不被静默降级）。
- 质量门槛字段命名为 `min_quality`（默认 0.5），与其余字典风格字段保持 snake_case。

### 与字典/类型镜像的口径说明

- ReviewRecord：字典与 §4.3 只定义枚举 judgement（passed_model/passed_human/needs_review/rejected）；src/types.ts 镜像已统一为该口径（不再有独立 result 字段），schema.ts 的单枚举列与之一致。
- ReportRevision.validation_run_id 是验证完成后回填的回指针，与 validation_run 构成双向引用，回填方向不建外键；绑定的精确性由 validation_run.input_hashes 与服务核对（§6.5）。
- IndexBuild 在字典的 corpus_revision 之外增补 corpus_id 以承载组合外键（最小补充列，已注释）。
- SQL 无法表达的约束（引文与块切片一致、依赖无环、JSON 数组成员归属、多态 subject 引用、IndexBuild 的 ready 切换）不写成数据库保证，由服务层与快照封存检查执行（§10、§5.3）。

### 设计引用

- v0.2 §3.1/§3.2/§3.3：来源与版本、去重与访问边界、解析块与原文映射；对象地址只由宿主解析、项目内 hash 去重。
- v0.2 §7.4/§8.1：操作单元、临时对象先写后登记、lease_generation（operation 表已建列，登记逻辑属后续工作包）、短事务与 SQLITE_BUSY、foreign_keys 回读。
- v0.2 §10：数据约束落实——组合键第一责任层、外键职责边界；§11.1：A01/A02/A03/A21 验收用例。
- docs/contracts/object-dictionary.md：全部 23 个业务对象（Project 至 Operation）的字段、写入口径与枚举，DDL 逐对象建模并附 schema_meta 版本表。

## 证据、依赖、快照与报告逻辑（P3/P4，纯函数）

以下模块为纯函数层，不接数据库、不做网络请求；存储接线属后续工作包。

- `canonical.ts`：确定性 JSON 序列化与稳定 hash（对象键排序、集合先排序，拒绝 NaN/undefined/循环引用/孤立代理项；§5.1）。
- `evidence.ts`：结论修订 append 语义（修改措辞/范围/类型必须新修订，复核不继承，A14）、证据关系登记（模型不能把复核方式填成人工，§8.2）、epistemic_status/freshness_status 判定表（§4.3）、来源链独立计数（A12）。
- `dependencies.ts`：推断依赖写入校验与环检测（A13）、影响传播收集（§4.4）。
- `snapshot.ts`：快照封存（全链完整性核对 → 确定性 manifest hash）、撤销（§5.1）。
- `report.ts`：报告树结构校验（产出 ValidationFinding）、引用清单确定性编号、报告修订组装（tree_hash / citation_manifest_hash；§6.1/§6.2）。

测试：test/canonical、evidence、dependencies、snapshot、report 共 72 用例。

### 待契约确认的口径（实现已在代码注释标注）

- §4.3“重大未处理冲突”：当前以“存在 judgement='rejected' 的反驳复核”为已处理，否则 disputed。
- 依赖完整的 inference 直接判 derived，不叠加矛盾判定。
- 只有反驳、无通过支持 → insufficient。
- ClaimScope 结构未冻结：版本排除用 `exclude_version:<label>` 条件约定；时间区间比较待 scope 结构化。
- table 单元以“声明 evidence_link_revision_ids”作为承载事实的结构标志（§6.1 单元类型系统未冻结）。
