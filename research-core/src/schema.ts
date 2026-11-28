// 全量数据库 DDL，按 docs/contracts/object-dictionary.md（权威对象字典）逐对象建模；
// 字典未冻结形状的字段取最小忠实列并就地注释。设计依据 docs/design/
// research-assistant-architecture-v0.2.md（下称 v0.2）§3.1、§3.4、§5.1、§6.2、§6.5、§7.4、§8.1。
//
// 关键落实点（v0.2 §10 数据约束如何落实）：
//   1. 项目范围表一律组合主键 (project_id, <entity>_id)，组合外键引用父表组合主键，
//      防止“单个 ID 存在但归属错误”；EvidenceAnchor 通过“引用列与父表唯一键同链”的
//      组合外键，把 source_version → parse_revision → document_block 的同链性下沉到
//      数据库层（引用存在性由外键负责；语义支持、授权等外键不负责，见 §10）。
//   2. 不可变对象用 BEFORE UPDATE 触发器 RAISE(ABORT) 保护不可变列：
//      DocumentBlock 的 text/text_sha256/locator/block_type、EvidenceAnchor 的全部引用与
//      引文列、ClaimRevision 的 statement/kind/scope、ParseRevision 的
//      parser_build/normalizer_version/config_hash。
//   3. RetrievalChunk 随 IndexBuild 级联删除（派生、可重建，§3.1）；其余外键一律
//      NO ACTION——§7.2 明确“不能依靠数据库级级联把引用历史悄悄抹去”，删除是显式
//      服务决策。IndexBuild.status 的“ready 前不切换”检查留给服务层（§5.3）。
//   4. DDL 全部 IF NOT EXISTS 幂等；schema_meta 记录 schema_version；表按外键依赖
//      拓扑排序（CREATE INDEX 要求目标表已存在）。
//
// 外键生效前提：每个连接必须 PRAGMA foreign_keys=ON 并回读核验（v0.2 §7.4 引用 T1），
// 由 src/storage.ts 的 openDatabase / assertForeignKeysOn 强制；schema 声明本身不保证
// 本连接执行外键。SQL 无法表达的约束（引文与切片一致、依赖无环、JSON 数组成员归属、
// 多态 subject 引用等）不在此伪装成数据库保证，由服务层与快照封存检查执行。

import type { DatabaseSync } from 'node:sqlite';

import { withTransaction } from './storage.ts';

/** DDL 版本；不兼容变更提升主版本并更新此值（v0.2 §10：schema 独立版本化）。 */
export const SCHEMA_VERSION = '1';

/**
 * 全量 DDL。语句均幂等（IF NOT EXISTS / INSERT OR IGNORE），可在已有库上重复执行；
 * 表按外键依赖拓扑排序。本字符串不得包含 BEGIN/COMMIT：事务包装由 initializeSchema
 * 用 withTransaction 统一施加（短事务 + SQLITE_BUSY 有界退避）。
 */
export const SCHEMA_SQL = `
-- ---------------------------------------------------------------
-- 元数据：schema 版本（v0.2 §10：schema、业务契约分别版本化）
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}');

-- ---------------------------------------------------------------
-- §1.1 Project：项目身份与策略纪元
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS project (
  project_id TEXT NOT NULL,
  policy_epoch TEXT NOT NULL,        -- 当前策略纪元；删除、授权撤回等事件会更新（Policy Service 维护）
  created_at TEXT NOT NULL,          -- ISO 8601，宿主/服务生成
  PRIMARY KEY (project_id)
);

-- ---------------------------------------------------------------
-- Task（v0.2 §6.4/§8.1）：任务运行状态与两类修订号的最小镜像。
-- 字典未单独登记 Task 形状；规格/问题清单内容未冻结，不在此建模。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task (
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN
    ('Planned','Running','Checking','Waiting','Paused','Reconciling','Done','Failed','Cancelled')),
  spec_revision INTEGER NOT NULL CHECK (spec_revision >= 0),       -- §8.1 task.spec_revision
  control_revision INTEGER NOT NULL CHECK (control_revision >= 0), -- §8.1 task.control_revision
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, task_id),
  FOREIGN KEY (project_id) REFERENCES project (project_id)
);

-- ---------------------------------------------------------------
-- §1.2 Corpus：资料集；成员变化使 revision 增加（§3.1）
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS corpus (
  project_id TEXT NOT NULL,
  corpus_id TEXT NOT NULL,
  name TEXT NOT NULL,                              -- 经服务登记
  revision INTEGER NOT NULL CHECK (revision >= 1), -- 成员版本号，服务维护；IndexBuild 绑定其值
  PRIMARY KEY (project_id, corpus_id),
  FOREIGN KEY (project_id) REFERENCES project (project_id)
);

-- ---------------------------------------------------------------
-- §1.5 ContentObject：按原始字节 hash 去重；对象地址只由宿主解析（§3.1）。
-- object_id 是不透明 ID；磁盘路径见 src/content.ts（<objectsRoot>/<project_id>/objects/<sha256>）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_object (
  project_id TEXT NOT NULL,
  object_id TEXT NOT NULL,         -- 宿主/服务生成，不透明；内容 hash 不作为访问凭证（§3.2）
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),      -- 原始字节 hash，服务计算
  byte_length INTEGER NOT NULL CHECK (byte_length >= 0), -- 服务计算
  media_type TEXT NOT NULL,        -- 获取/导入过程登记
  object_state TEXT NOT NULL CHECK (object_state IN ('temporary','visible','deleted')),
    -- 取值未在 v0.2 中枚举：temporary=已落盘未登记可见（A21 不可见）；visible=登记可见；
    -- deleted 预留 D09（删除时清理原文与解析副本，当前策略优先于历史快照）。
  created_at TEXT NOT NULL,        -- 登记时间（字典未列；用于诊断 temporary 遗留，最小补充列）
  PRIMARY KEY (project_id, object_id),
  UNIQUE (project_id, sha256),     -- 项目内按原始字节 hash 去重（§3.2；不做跨项目物理共享）
  FOREIGN KEY (project_id) REFERENCES project (project_id)
);

-- ---------------------------------------------------------------
-- §1.3 Source：URI 是身份线索，不是内容版本（§3.1）。
-- canonical_uri 按 §3.1 归一化规则由调用方/归一化模块处理，此处按字面登记唯一性。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS source (
  project_id TEXT NOT NULL,
  source_id TEXT NOT NULL,         -- 宿主/服务生成；不可由模型指定（§3.1）
  origin_type TEXT NOT NULL,       -- 取值未在 v0.2 中枚举；获取/导入过程登记
  canonical_uri TEXT NOT NULL,
  publisher TEXT,                  -- 允许未知
  upstream_source_id TEXT,         -- 转载关系，允许未知（A12：同链转载不计独立来源）
  PRIMARY KEY (project_id, source_id),
  UNIQUE (project_id, canonical_uri), -- 同项目内同规范 URI 只建一个 Source（A02 按 URI 找版本链）
  FOREIGN KEY (project_id) REFERENCES project (project_id),
  FOREIGN KEY (project_id, upstream_source_id) REFERENCES source (project_id, source_id)
    -- 子键含 NULL 时 SQLite 不实施该约束：转载关系可未知（§3.1）
);

-- ---------------------------------------------------------------
-- §1.6 SourceVersion：同来源同内容对象复用版本（§3.1、A01）；
-- 同 URI 正文改变产生新版本，旧报告不改绑（A02）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS source_version (
  project_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL, -- 宿主/服务生成；不可由模型指定（§3.1）
  source_id TEXT NOT NULL,
  object_id TEXT NOT NULL,         -- 组合键关联（§10：防止“单个 ID 存在但归属错误”）
  version_label TEXT NOT NULL,     -- 经服务登记
  first_observed_at TEXT NOT NULL, -- 服务记录；资料描述的事件时间与文档发布时间不在本表（§3.1）
  PRIMARY KEY (project_id, source_version_id),
  UNIQUE (project_id, source_id, object_id), -- 同来源同内容对象唯一 → 版本复用（A01）
  FOREIGN KEY (project_id, source_id) REFERENCES source (project_id, source_id),
  FOREIGN KEY (project_id, object_id) REFERENCES content_object (project_id, object_id)
);

-- ---------------------------------------------------------------
-- §1.4 Acquisition：每次实际获取保留独立回执（§3.1、D02）；同内容多次获取
-- 不重复产生内容版本（A01）。发布时间未知则为空（§3.1）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS acquisition (
  project_id TEXT NOT NULL,
  acquisition_id TEXT NOT NULL,    -- 获取回执身份，宿主/服务生成
  source_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL, -- 本次获取对应的内容版本；服务按内容关联（D02）
  observed_at TEXT NOT NULL,       -- 实际获取时间，服务记录（与发布时间分开，§3.1）
  effective_uri TEXT NOT NULL,     -- 实际生效 URI
  response_metadata TEXT,          -- JSON：响应元数据，允许 NULL（未冻结形状）
  PRIMARY KEY (project_id, acquisition_id),
  FOREIGN KEY (project_id, source_id) REFERENCES source (project_id, source_id),
  FOREIGN KEY (project_id, source_version_id) REFERENCES source_version (project_id, source_version_id)
);

-- ---------------------------------------------------------------
-- §1.7 ParseRevision：同一原始内容用不同解析器产生独立解析修订（§3.1、A03）；
-- 修正解析产生新解析修订，不改写旧块（§3.1）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parse_revision (
  project_id TEXT NOT NULL,
  parse_revision_id TEXT NOT NULL, -- 宿主/服务生成
  source_version_id TEXT NOT NULL,
  parser_build TEXT NOT NULL,      -- Parse Worker 结果包，宿主校验后登记（§2）
  normalizer_version TEXT NOT NULL, -- 同上
  config_hash TEXT NOT NULL CHECK (length(config_hash) = 64), -- 解析配置 hash（UTF-8 SHA-256 十六进制）
  quality REAL NOT NULL,           -- 解析质量；关键内容不足时服务返回 PARSE_QUALITY_LOW（§8.3）。
                                   -- v0.2 未冻结质量刻度，DDL 不加范围 CHECK，由服务层约定。
  PRIMARY KEY (project_id, parse_revision_id),
  UNIQUE (project_id, source_version_id, parse_revision_id),
    -- 供 EvidenceAnchor 的同链组合外键引用（数据库层保证锚点的版本/解析同链，§10）
  UNIQUE (project_id, source_version_id, parser_build, normalizer_version, config_hash),
    -- 同版本同解析配置 → 复用解析修订（A03 的复用面）
  FOREIGN KEY (project_id, source_version_id) REFERENCES source_version (project_id, source_version_id)
);

-- ---------------------------------------------------------------
-- §1.8 DocumentBlock：已被引用后不原地改文本或定位；修正产生新解析修订（§3.1）。
-- text 是规范化文本（NFC、LF）；span 以码点计（§3.3，A05），块内 span 校验在服务层。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_block (
  project_id TEXT NOT NULL,
  block_id TEXT NOT NULL,          -- 宿主/服务生成
  parse_revision_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0), -- 块序号（0 起），解析输出
  block_type TEXT NOT NULL,        -- 段落、标题、列表项、表格单元、图片说明等稳定块（§3.3）；
                                   -- 取值未冻结，不设 CHECK
  text TEXT NOT NULL,              -- 规范化文本（NFC、LF；不折叠内部空格）
  text_sha256 TEXT NOT NULL CHECK (length(text_sha256) = 64), -- 服务计算（UTF-8 SHA-256）
  locator TEXT NOT NULL,           -- JSON：§3.3 定位（PDF page_index 从 0 起 + display_page_label；
                                   -- 网页绑定保存的快照；Markdown 绑定文件版本，行号只作展示）
  source_map TEXT,                 -- JSON：与原文的映射；坐标以页面为单位，记录旋转与坐标系（§3.3）。
                                   -- 允许 NULL：映射不完整对应 quality_flags=source_map_incomplete
  PRIMARY KEY (project_id, block_id),
  UNIQUE (project_id, parse_revision_id, ordinal),
  UNIQUE (project_id, parse_revision_id, block_id),
    -- 供 EvidenceAnchor 的同链组合外键引用（锚点 block 必须属于其声称的解析修订）
  FOREIGN KEY (project_id, parse_revision_id) REFERENCES parse_revision (project_id, parse_revision_id)
);

-- ---------------------------------------------------------------
-- §2.1 EvidenceAnchor：指向不可变解析块内的精确文本范围（§4.1）。
-- 两条同链组合外键把“版本→解析→块”的同链性下沉到数据库（§10 第一道）；
-- span 与块切片一致、quote_sha256 重算一致等跨字段检查仍由服务执行（附录 A 末段）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evidence_anchor (
  project_id TEXT NOT NULL,
  anchor_id TEXT NOT NULL,         -- 宿主生成（§4.1）
  source_version_id TEXT NOT NULL, -- 必须属于当前项目与获准资料集
  parse_revision_id TEXT NOT NULL, -- 必须属于指定内容版本（经下方组合外键保证）
  block_id TEXT NOT NULL,          -- 必须属于该解析修订（经下方组合外键保证）
  span_start INTEGER NOT NULL CHECK (span_start >= 0),     -- 码点左闭右开区间 [start, end)（§3.3）
  span_end INTEGER NOT NULL CHECK (span_end > span_start), -- ≤ 块码点长度由服务校验（跨行无法用 CHECK）
  quote TEXT NOT NULL,             -- 必须等于块中该范围（服务校验，§4.1）
  quote_sha256 TEXT NOT NULL CHECK (length(quote_sha256) = 64), -- 宿主重算，不信任调用方（§4.1）
  locator TEXT NOT NULL,           -- JSON：由块解析结果导出，不由模型自由填写（§4.1）
  quality_flags TEXT NOT NULL DEFAULT '[]', -- JSON 数组：OCR、表格映射等问题，不允许静默丢弃
  PRIMARY KEY (project_id, anchor_id),
  FOREIGN KEY (project_id, source_version_id, parse_revision_id)
    REFERENCES parse_revision (project_id, source_version_id, parse_revision_id),
  FOREIGN KEY (project_id, parse_revision_id, block_id)
    REFERENCES document_block (project_id, parse_revision_id, block_id)
);

-- ---------------------------------------------------------------
-- §1.9 IndexBuild：ready 前不切换（§5.3）；status 的取值与切换检查留给服务层。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS index_build (
  project_id TEXT NOT NULL,
  index_build_id TEXT NOT NULL,    -- 宿主/服务生成；全文、向量、重排各有独立 build ID（§5.3）
  corpus_id TEXT NOT NULL,         -- 字典只列 corpus_revision；补 corpus_id 以承载组合外键（最小补充列）
  corpus_revision INTEGER NOT NULL, -- 对应资料集版本（登记时的值；值本身不可外键，由服务核对）
  parser_set TEXT NOT NULL,        -- JSON：解析器集合，服务记录
  chunker_build TEXT NOT NULL,
  tokenizer_build TEXT NOT NULL,
  embedding_build TEXT NOT NULL,
  status TEXT NOT NULL,            -- 含 ready；其余取值未在 v0.2 中枚举，切换检查留给服务层（§5.3）
  PRIMARY KEY (project_id, index_build_id),
  FOREIGN KEY (project_id, corpus_id) REFERENCES corpus (project_id, corpus_id)
);

-- ---------------------------------------------------------------
-- §1.10 RetrievalChunk：派生、可重建；chunk_id 仅用于检索诊断（D01），
-- 不能成为报告唯一引用位置（§3.1）。随 IndexBuild 级联删除。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retrieval_chunk (
  project_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,          -- 宿主/服务生成
  index_build_id TEXT NOT NULL,
  block_ranges TEXT NOT NULL,      -- JSON：覆盖的解析块范围，保留每段 block_id 与范围（§3.3）
  index_text TEXT NOT NULL,        -- 检索用规范化文本；更宽松的检索规范化只改这里（§3.3）
  PRIMARY KEY (project_id, chunk_id),
  FOREIGN KEY (project_id, index_build_id) REFERENCES index_build (project_id, index_build_id)
    ON DELETE CASCADE -- 唯一允许的级联：派生索引可重建（§3.1）；删除原始引用不走级联（§7.2）
);

-- ---------------------------------------------------------------
-- §2.2 Claim / ClaimRevision：Claim 是逻辑身份，ClaimRevision 是特定措辞和范围（§4.2）。
-- 修改 statement、scope 或 kind 必须创建新修订（D03、A14）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claim (
  project_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,          -- 逻辑结论身份，宿主/服务生成
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, claim_id),
  FOREIGN KEY (project_id) REFERENCES project (project_id)
);

CREATE TABLE IF NOT EXISTS claim_revision (
  project_id TEXT NOT NULL,
  claim_revision_id TEXT NOT NULL, -- 不可变修订，宿主/服务生成
  claim_id TEXT NOT NULL,
  task_id TEXT NOT NULL,           -- 所属研究；服务校验归属（§8.1 可信上下文）
  question_id TEXT NOT NULL,       -- 回答的子问题
  statement TEXT NOT NULL,         -- 能独立判断的一项主张（模型候选，服务登记）
  kind TEXT NOT NULL CHECK (kind IN
    ('reported_fact','empirical_result','inference','recommendation')),
  scope TEXT NOT NULL,             -- JSON：对象、版本、时间、样本或环境、限制条件（结构未冻结，§4.2）
  epistemic_status TEXT NOT NULL CHECK (epistemic_status IN
    ('supported','disputed','insufficient','derived')), -- 服务按规则计算，不接受调用方给定（§4.2）
  freshness_status TEXT NOT NULL CHECK (freshness_status IN
    ('current_in_scope','review_required','out_of_scope')), -- 服务按规则计算；不匹配时 review_required
  authored_by TEXT NOT NULL,       -- 候选产生方式
  created_at TEXT NOT NULL,
  superseded_by TEXT,              -- 被更新修订取代时指向新修订（§10 修订不可原地改语义）
  PRIMARY KEY (project_id, claim_revision_id),
  FOREIGN KEY (project_id, claim_id) REFERENCES claim (project_id, claim_id),
  FOREIGN KEY (project_id, task_id) REFERENCES task (project_id, task_id)
);

-- ---------------------------------------------------------------
-- §2.3 EvidenceLinkRevision：绑定一个 claim_revision 与一组锚点的候选关系（§4.3）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evidence_link_revision (
  project_id TEXT NOT NULL,
  evidence_link_revision_id TEXT NOT NULL, -- 如 elr_*（§9.2），宿主/服务生成
  claim_revision_id TEXT NOT NULL, -- 绑定的结论修订（一个）
  anchor_ids TEXT NOT NULL,        -- JSON 数组：锚点集合。SQLite 无法对 JSON 数组成员建外键；
                                   -- 成员存在性与项目范围由服务与 snapshot.seal 核对（§10）
  relation TEXT NOT NULL CHECK (relation IN ('supports','contradicts','qualifies','context_only')),
  review_method TEXT,              -- 复核方式；模型不能自报人工（§8.2），校验在服务层，取值未冻结
  authored_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, evidence_link_revision_id),
  FOREIGN KEY (project_id, claim_revision_id) REFERENCES claim_revision (project_id, claim_revision_id)
);

-- ---------------------------------------------------------------
-- §2.4 ReviewRecord：judgement 为语义复核结果（§4.3 枚举）。
-- 注意：src/types.ts 的 ReviewRecord 镜像另有自由文本 judgement + ReviewResult 两个字段，
-- 以字典为准这里只保留枚举 judgement 列（差异已在 README 记录）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_record (
  project_id TEXT NOT NULL,
  review_id TEXT NOT NULL,
  subject_type TEXT NOT NULL CHECK (subject_type IN
    ('evidence_link_revision','claim_revision','report_revision')),
  subject_revision_id TEXT NOT NULL, -- 多态引用：SQLite 无法对多类型目标建外键，由服务校验存在与归属
  judgement TEXT NOT NULL CHECK (judgement IN
    ('passed_model','passed_human','needs_review','rejected')),
  method TEXT NOT NULL CHECK (method IN ('model','human')), -- 模型不能自报人工（§8.2）
  reviewer_build TEXT NOT NULL,    -- 模型复核须独立记录构建标识（§4.3）
  input_hash TEXT NOT NULL CHECK (length(input_hash) = 64), -- 服务计算
  rationale TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  PRIMARY KEY (project_id, review_id)
);

-- ---------------------------------------------------------------
-- §2.5 ClaimDependency：依赖必须为有向无环图（§4.4）；自引用用 CHECK 表达，
-- 全图环检查是服务层职责（A13），数据库无法表达。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claim_dependency (
  project_id TEXT NOT NULL,
  claim_dependency_id TEXT NOT NULL,
  parent_claim_revision_id TEXT NOT NULL, -- 上游结论修订
  child_claim_revision_id TEXT NOT NULL,  -- 下游结论修订
  dependency_type TEXT NOT NULL CHECK (dependency_type IN ('premise','derivation','qualification')),
  rationale TEXT NOT NULL,         -- 推导说明：显式保存，不凭报告正文推测（§3.4）
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, claim_dependency_id),
  CHECK (parent_claim_revision_id <> child_claim_revision_id), -- 自引用拒绝（A13 的一部分）
  FOREIGN KEY (project_id, parent_claim_revision_id) REFERENCES claim_revision (project_id, claim_revision_id),
  FOREIGN KEY (project_id, child_claim_revision_id) REFERENCES claim_revision (project_id, claim_revision_id)
);

-- ---------------------------------------------------------------
-- §3.1 ResearchSnapshot：固定本次研究输入与选中修订集合（§5.1）。
-- 集合字段为 JSON 数组；成员的存在性与同链性由 snapshot.seal 全链核对（§10）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_snapshot (
  project_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,         -- 宿主/服务生成
  task_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('draft','sealed','revoked')), -- 服务维护（§5.1）
  task_spec_revision TEXT NOT NULL,  -- 快照固定的规格修订
  question_ids TEXT NOT NULL,        -- JSON
  source_version_ids TEXT NOT NULL,  -- JSON
  parse_revision_ids TEXT NOT NULL,  -- JSON
  claim_revision_ids TEXT NOT NULL,  -- JSON
  evidence_link_revision_ids TEXT NOT NULL, -- JSON
  review_record_ids TEXT NOT NULL,   -- JSON
  claim_dependency_ids TEXT NOT NULL, -- JSON
  retrieval_config TEXT,             -- JSON：检索配置（未冻结）
  validation_policy_id TEXT NOT NULL,
  policy_epoch TEXT NOT NULL,        -- 请求上下文只能引用当前纪元（§7.2）
  sealed_manifest_hash TEXT CHECK (sealed_manifest_hash IS NULL OR length(sealed_manifest_hash) = 64),
  sealed_at TEXT,
  revoked_reason TEXT,               -- 资料删除、权限撤回可标记 revoked（§5.1、D09）
  PRIMARY KEY (project_id, snapshot_id),
  FOREIGN KEY (project_id, task_id) REFERENCES task (project_id, task_id)
);

-- ---------------------------------------------------------------
-- §4.1 ReportRevision：绑定 sealed 快照与验证记录（§6.2、D06）。
-- validation_run_id 是验证完成后回填的回指针：与 validation_run 表构成双向引用，
-- 为避免“先有报告还是先有验证”的建表循环，回填方向不建外键；
-- 绑定的精确性由 validation_run.input_hashes 与服务核对（§6.5）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_revision (
  project_id TEXT NOT NULL,
  report_revision_id TEXT NOT NULL,  -- 如 rr_*（§9.3），宿主/服务生成
  snapshot_id TEXT NOT NULL,         -- 服务校验为 sealed（§6.2）
  tree_hash TEXT NOT NULL CHECK (length(tree_hash) = 64),                -- 系统生成
  citation_manifest_hash TEXT NOT NULL CHECK (length(citation_manifest_hash) = 64),
  artifact_hash TEXT CHECK (artifact_hash IS NULL OR length(artifact_hash) = 64),
  validation_policy_id TEXT NOT NULL,
  validation_run_id TEXT,            -- 见上方注释：回填列，不建外键
  delivery_status TEXT NOT NULL CHECK (delivery_status IN
    ('draft','delivered_complete','delivered_partial','blocked')), -- D07：完整交付与阶段交付分开
  review_level TEXT NOT NULL CHECK (review_level IN ('model_assisted','human_reviewed_scoped')),
  PRIMARY KEY (project_id, report_revision_id),
  FOREIGN KEY (project_id, snapshot_id) REFERENCES research_snapshot (project_id, snapshot_id)
);

-- ---------------------------------------------------------------
-- §5.2 ValidationRun：绑定精确输入（§6.5）；长耗时验证不持有写事务（§7.3），
-- 本表只在验证完成后短事务登记。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS validation_run (
  project_id TEXT NOT NULL,
  validation_run_id TEXT NOT NULL,
  report_revision_id TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (policy IN ('exploratory','standard','reviewed')), -- §6.4 交付政策
  layer_results TEXT NOT NULL,       -- JSON：V0–V4 各层结果（§6.3）
  input_hashes TEXT NOT NULL,        -- JSON：绑定的精确输入 hash（系统生成，§6.5）
  critical_question_coverage TEXT,   -- JSON：任务规格预先声明的关键问题覆盖（服务记录，§6.3）
  unresolved_finding_ids TEXT,       -- JSON：未解决发现（finding_id 数组）
  delivery_eligibility TEXT NOT NULL CHECK (delivery_eligibility IN
    ('complete','partial_only','blocked')), -- 服务计算的可交付判定（§6.5）
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, validation_run_id),
  FOREIGN KEY (project_id, report_revision_id) REFERENCES report_revision (project_id, report_revision_id)
);

-- ---------------------------------------------------------------
-- §5.1 ValidationFinding：验证器只返回问题，不自行关闭检查项（§6.5）。
-- finding_id 在登记时由宿主/服务生成（字典未冻结身份列；最小补充）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS validation_finding (
  project_id TEXT NOT NULL,
  finding_id TEXT NOT NULL,
  validation_run_id TEXT NOT NULL,
  code TEXT NOT NULL,                -- 发现编码，验证器产生
  layer TEXT NOT NULL CHECK (layer IN ('V0','V1','V2','V3','V4')), -- §6.3
  severity TEXT NOT NULL CHECK (severity IN
    ('blocks_delivery','blocks_complete_delivery','warning')), -- 不能把硬阻断降级为警告（§6.3）
  target_type TEXT NOT NULL,         -- 如 question（§9.3 示例）
  target_revision_id TEXT NOT NULL,
  message TEXT NOT NULL,
  repair_action TEXT NOT NULL CHECK (repair_action IN
    ('repair_anchor','revise_claim','add_evidence','resolve_scope','show_conflict',
     'mark_gap','rerender','reauthorize')), -- 受限枚举（§6.5）
  evidence_refs TEXT NOT NULL DEFAULT '[]', -- JSON：证据引用
  method TEXT CHECK (method IS NULL OR method IN ('model','human')), -- 语义发现另存（§6.5）
  reviewer_build TEXT,
  PRIMARY KEY (project_id, finding_id),
  FOREIGN KEY (project_id, validation_run_id) REFERENCES validation_run (project_id, validation_run_id)
);

-- ---------------------------------------------------------------
-- §4.2 CitationManifest 条目表：编号属于报告修订，不作为全局身份（§6.2），
-- 由系统生成；映射目标含展示位置等未冻结字段，以最小 JSON 组登记。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS citation_manifest_entry (
  project_id TEXT NOT NULL,
  report_revision_id TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1), -- 报告内引用编号
  claim_revision_id TEXT NOT NULL,
  evidence_link_revision_ids TEXT NOT NULL, -- JSON
  anchor_ids TEXT NOT NULL,          -- JSON
  source_version_ids TEXT NOT NULL,  -- JSON
  PRIMARY KEY (project_id, report_revision_id, number),
  FOREIGN KEY (project_id, report_revision_id) REFERENCES report_revision (project_id, report_revision_id),
  FOREIGN KEY (project_id, claim_revision_id) REFERENCES claim_revision (project_id, claim_revision_id)
);

-- ---------------------------------------------------------------
-- §6.1 Operation：操作单元与幂等（v0.2 §7.4、§8.1）。
-- 相同幂等键 + 同语义请求返回既有 operation_id；同键不同语义返回
-- IDEMPOTENCY_CONFLICT（由服务按 intent_hash 比较，数据库只保证键唯一）。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS operation (
  project_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,        -- 宿主/服务生成
  operation_kind TEXT NOT NULL,      -- 导入/解析/结论提交/快照封存/报告渲染（§7.4）；取值未冻结
  idempotency_key TEXT NOT NULL,     -- 调用方提供（写命令必带，§8.1）
  intent_hash TEXT NOT NULL CHECK (length(intent_hash) = 64),
    -- 请求语义 hash：基于版本化的规范化业务字段，排除 request_id 等传输噪声（§8.1）
  status TEXT NOT NULL CHECK (status IN
    ('accepted','running','succeeded','failed','reconciling','cancelled')), -- §8.2 operation.inspect
  lease_generation INTEGER NOT NULL DEFAULT 0 CHECK (lease_generation >= 0),
    -- 作业租约代际：取消或改变相关输入时递增，使迟到回执失效（§7.4、A22）
  attempt INTEGER NOT NULL DEFAULT 0, -- 重试/尝试计数（服务维护）
  receipt TEXT,                      -- JSON：操作完成后的结果回执（未冻结形状）
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, operation_id),
  UNIQUE (project_id, idempotency_key),
  FOREIGN KEY (project_id) REFERENCES project (project_id)
);

-- ---------------------------------------------------------------
-- 辅助索引（查询路径；唯一性由上方 UNIQUE/PK 承担）
-- ---------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_acquisition_source ON acquisition (project_id, source_id);
CREATE INDEX IF NOT EXISTS idx_evidence_anchor_block ON evidence_anchor (project_id, block_id);
CREATE INDEX IF NOT EXISTS idx_claim_revision_claim ON claim_revision (project_id, claim_id);
CREATE INDEX IF NOT EXISTS idx_retrieval_chunk_build ON retrieval_chunk (project_id, index_build_id);

-- ---------------------------------------------------------------
-- 不可变列保护：BEFORE UPDATE 触发器 RAISE(ABORT)（v0.2 §3.1“已被引用后不原地改
-- 文本或定位”、§4.2“修改即创建新修订”、§10“修订不可原地改语义”）。
-- 触发器只在对应列出现在 SET 中时触发；列名与字典写入口径一致。
-- ---------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_document_block_immutable
BEFORE UPDATE OF text, text_sha256, locator, block_type ON document_block
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'document_block 的 text/text_sha256/locator/block_type 不可原地修改：修正解析请创建新 ParseRevision（v0.2 §3.1、A03）');
END;

CREATE TRIGGER IF NOT EXISTS trg_evidence_anchor_immutable
BEFORE UPDATE OF source_version_id, parse_revision_id, block_id,
                 span_start, span_end, quote, quote_sha256, locator, quality_flags
ON evidence_anchor
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'evidence_anchor 的引用与引文列不可原地修改：改变的证据必须新增锚点（v0.2 §4.1、§7.1）');
END;

CREATE TRIGGER IF NOT EXISTS trg_claim_revision_immutable
BEFORE UPDATE OF statement, kind, scope ON claim_revision
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'claim_revision 的 statement/kind/scope 不可原地修改：修改即创建新修订（v0.2 §4.2、D03、A14）');
END;

CREATE TRIGGER IF NOT EXISTS trg_parse_revision_immutable
BEFORE UPDATE OF parser_build, normalizer_version, config_hash ON parse_revision
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'parse_revision 的 parser_build/normalizer_version/config_hash 不可原地修改：同内容不同解析器产生独立修订（v0.2 §3.1、A03）');
END;
`;

/**
 * 在数据库上执行全量 DDL。幂等：可在同一连接重复调用（IF NOT EXISTS / INSERT OR IGNORE）。
 * 以单个短事务执行（BEGIN IMMEDIATE），繁忙时按 withTransaction 的有界退避重试。
 * 前提：连接已开启 foreign_keys（openDatabase 保证；否则外键声明形同虚设，T1）。
 */
export async function initializeSchema(db: DatabaseSync): Promise<void> {
  await withTransaction(db, () => {
    db.exec(SCHEMA_SQL);
  });
}
