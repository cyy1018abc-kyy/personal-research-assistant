// 证据逻辑的存储接线（最小切片）：把 P3/P4 纯函数的产物写入 P2 的 SQLite 表，
// 并从数据库读回块与锚点用于复核。
//
// 口径：
//   - 所有 ID 与 hash 由本服务生成/计算，不接受调用方给定（§3.1、§4.1）；
//   - 锚点只接受“块 + 引文”：span 由服务在块文本中定位（码点），引文必须在块内恰好出现一次，
//     随后用 verifyAnchor 复核再写入；锚点的版本/解析/块同链由 DDL 组合外键保证；
//   - 结论修订初始 epistemic_status='insufficient'、freshness_status='review_required'
//     （尚无复核记录），之后由 refreshEpistemicStatus 按 §4.3 规则重算；
//   - 每个写函数各自是一个短事务；本切片不接 operations 账本与授权检查（见 ARCHITECTURE）。

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { verifyAnchor } from '../anchor.ts';
import { addClaimDependency } from '../dependencies.ts';
import { computeEpistemicStatus, createEvidenceLink } from '../evidence.ts';
import { ResearchCoreError, ANCHOR_MISMATCH, VALIDATION_BLOCKED } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import { codePointLength } from '../spans.ts';
import { withTransaction } from '../storage.ts';
import type {
  AnchorLocator,
  CitationManifest,
  ClaimDependency,
  ClaimKind,
  ClaimRevision,
  ClaimScope,
  DependencyType,
  EvidenceAnchor,
  EvidenceLinkRevision,
  EvidenceRelation,
  ReportRevision,
  ResearchSnapshot,
  ReviewRecord,
} from '../types.ts';

export function generateId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// 读：块、项目纪元
// ---------------------------------------------------------------------------

export interface StoredBlock {
  project_id: string;
  block_id: string;
  parse_revision_id: string;
  source_version_id: string;
  ordinal: number;
  block_type: string;
  text: string;
  locator: AnchorLocator;
}

const BLOCK_SELECT = `
  SELECT b.project_id, b.block_id, b.parse_revision_id, p.source_version_id,
         b.ordinal, b.block_type, b.text, b.locator
    FROM document_block b
    JOIN parse_revision p
      ON p.project_id = b.project_id AND p.parse_revision_id = b.parse_revision_id`;

function rowToBlock(row: Record<string, unknown>): StoredBlock {
  return {
    project_id: row.project_id as string,
    block_id: row.block_id as string,
    parse_revision_id: row.parse_revision_id as string,
    source_version_id: row.source_version_id as string,
    ordinal: Number(row.ordinal),
    block_type: row.block_type as string,
    text: row.text as string,
    locator: JSON.parse(row.locator as string) as AnchorLocator,
  };
}

export function getBlock(db: DatabaseSync, projectId: string, blockId: string): StoredBlock | undefined {
  const row = db
    .prepare(`${BLOCK_SELECT} WHERE b.project_id = ? AND b.block_id = ?`)
    .get(projectId, blockId) as Record<string, unknown> | undefined;
  return row ? rowToBlock(row) : undefined;
}

export function listBlocks(db: DatabaseSync, projectId: string, parseRevisionId: string): StoredBlock[] {
  const rows = db
    .prepare(`${BLOCK_SELECT} WHERE b.project_id = ? AND b.parse_revision_id = ? ORDER BY b.ordinal`)
    .all(projectId, parseRevisionId) as Record<string, unknown>[];
  return rows.map(rowToBlock);
}

/** 块所在小节：同一解析修订内，该块之前（含自身）最近的标题块文本；没有则为 null。 */
export function sectionHeadingFor(db: DatabaseSync, block: StoredBlock): string | null {
  const row = db
    .prepare(
      `SELECT text FROM document_block
        WHERE project_id = ? AND parse_revision_id = ? AND ordinal <= ? AND block_type LIKE 'heading%'
        ORDER BY ordinal DESC LIMIT 1`,
    )
    .get(block.project_id, block.parse_revision_id, block.ordinal) as { text: string } | undefined;
  return row?.text ?? null;
}

export function getPolicyEpoch(db: DatabaseSync, projectId: string): string {
  const row = db.prepare('SELECT policy_epoch FROM project WHERE project_id = ?').get(projectId) as
    | { policy_epoch: string }
    | undefined;
  if (!row) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '项目不存在', { details: { reason: 'project_not_found' } });
  }
  return row.policy_epoch;
}

// ---------------------------------------------------------------------------
// 任务
// ---------------------------------------------------------------------------

export async function createTask(db: DatabaseSync, projectId: string): Promise<string> {
  const taskId = generateId('task');
  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO task (project_id, task_id, status, spec_revision, control_revision, created_at)
       VALUES (?, ?, 'Running', 1, 0, ?)`,
    ).run(projectId, taskId, nowIso());
  });
  return taskId;
}

export async function setTaskStatus(
  db: DatabaseSync,
  projectId: string,
  taskId: string,
  status: 'Running' | 'Checking' | 'Done' | 'Failed',
): Promise<void> {
  await withTransaction(db, () => {
    db.prepare('UPDATE task SET status = ? WHERE project_id = ? AND task_id = ?').run(status, projectId, taskId);
  });
}

// ---------------------------------------------------------------------------
// 锚点
// ---------------------------------------------------------------------------

/** 引文在文本中的全部码点起点。 */
function codePointOccurrences(text: string, quote: string): number[] {
  const starts: number[] = [];
  let from = 0;
  for (;;) {
    const idx = text.indexOf(quote, from);
    if (idx < 0) {
      break;
    }
    starts.push(codePointLength(text.slice(0, idx)));
    from = idx + 1;
  }
  return starts;
}

export interface RegisterAnchorInput {
  project_id: string;
  /** 在哪个解析修订里找引文。 */
  parse_revision_id: string;
  /** 逐字引文（不自动 trim，§3.3）。必须在该解析修订的某一个块中恰好出现一次。 */
  quote: string;
  /** 可选：限定到某个块，引文出现在多个块时用于消歧。 */
  block_id?: string;
}

/**
 * 按引文登记锚点：服务在块文本中定位 span（码点），重算 quote_sha256，verifyAnchor 复核后写入。
 * 引文找不到或出现多处 → ANCHOR_MISMATCH（不猜测位置）。
 */
export async function registerAnchor(db: DatabaseSync, input: RegisterAnchorInput): Promise<EvidenceAnchor> {
  if (typeof input.quote !== 'string' || input.quote.length === 0) {
    throw new ResearchCoreError(ANCHOR_MISMATCH, '引文不能为空', { details: { reason: 'quote_empty' } });
  }
  const candidates =
    input.block_id !== undefined
      ? [getBlock(db, input.project_id, input.block_id)].filter(
          (b): b is StoredBlock => b !== undefined && b.parse_revision_id === input.parse_revision_id,
        )
      : listBlocks(db, input.project_id, input.parse_revision_id);

  const hits: { block: StoredBlock; start: number }[] = [];
  for (const block of candidates) {
    for (const start of codePointOccurrences(block.text, input.quote)) {
      hits.push({ block, start });
    }
  }
  if (hits.length !== 1) {
    throw new ResearchCoreError(
      ANCHOR_MISMATCH,
      hits.length === 0 ? `引文未在资料中逐字出现：「${input.quote}」` : `引文在资料中出现 ${hits.length} 次，需指定块`,
      { details: { reason: hits.length === 0 ? 'quote_not_found' : 'quote_ambiguous', occurrences: hits.length } },
    );
  }
  const { block, start } = hits[0] as { block: StoredBlock; start: number };
  const anchor: EvidenceAnchor = {
    schema_version: '1.0',
    anchor_id: generateId('anc'),
    project_id: input.project_id,
    source_version_id: block.source_version_id,
    parse_revision_id: block.parse_revision_id,
    block_id: block.block_id,
    span: { start, end: start + codePointLength(input.quote) },
    quote: input.quote,
    quote_sha256: sha256Hex(input.quote),
    locator: block.locator,
    quality_flags: [],
  };
  verifyAnchor(anchor, block.text);

  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO evidence_anchor (project_id, anchor_id, source_version_id, parse_revision_id, block_id,
                                    span_start, span_end, quote, quote_sha256, locator, quality_flags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      anchor.project_id,
      anchor.anchor_id,
      anchor.source_version_id,
      anchor.parse_revision_id,
      anchor.block_id,
      anchor.span.start,
      anchor.span.end,
      anchor.quote,
      anchor.quote_sha256,
      JSON.stringify(anchor.locator),
      JSON.stringify(anchor.quality_flags),
    );
  });
  return anchor;
}

export function getAnchor(db: DatabaseSync, projectId: string, anchorId: string): EvidenceAnchor | undefined {
  const row = db
    .prepare('SELECT * FROM evidence_anchor WHERE project_id = ? AND anchor_id = ?')
    .get(projectId, anchorId) as Record<string, unknown> | undefined;
  if (!row) {
    return undefined;
  }
  return {
    schema_version: '1.0',
    anchor_id: row.anchor_id as string,
    project_id: row.project_id as string,
    source_version_id: row.source_version_id as string,
    parse_revision_id: row.parse_revision_id as string,
    block_id: row.block_id as string,
    span: { start: Number(row.span_start), end: Number(row.span_end) },
    quote: row.quote as string,
    quote_sha256: row.quote_sha256 as string,
    locator: JSON.parse(row.locator as string) as AnchorLocator,
    quality_flags: JSON.parse(row.quality_flags as string) as EvidenceAnchor['quality_flags'],
  };
}

// ---------------------------------------------------------------------------
// 结论、证据关系、依赖
// ---------------------------------------------------------------------------

export interface RegisterClaimInput {
  project_id: string;
  task_id: string;
  question_id: string;
  statement: string;
  kind: ClaimKind;
  scope?: ClaimScope;
  authored_by: string;
}

export async function registerClaim(db: DatabaseSync, input: RegisterClaimInput): Promise<ClaimRevision> {
  if (typeof input.statement !== 'string' || input.statement.trim().length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '结论措辞不能为空', { details: { reason: 'statement_empty' } });
  }
  const createdAt = nowIso();
  const claim: ClaimRevision = {
    claim_id: generateId('clm'),
    claim_revision_id: generateId('cr'),
    project_id: input.project_id,
    task_id: input.task_id,
    question_id: input.question_id,
    statement: input.statement,
    kind: input.kind,
    scope: input.scope ?? {},
    epistemic_status: 'insufficient',
    freshness_status: 'review_required',
    authored_by: input.authored_by,
    created_at: createdAt,
  };
  await withTransaction(db, () => {
    db.prepare('INSERT INTO claim (project_id, claim_id, created_at) VALUES (?, ?, ?)').run(
      claim.project_id,
      claim.claim_id,
      createdAt,
    );
    db.prepare(
      `INSERT INTO claim_revision (project_id, claim_revision_id, claim_id, task_id, question_id, statement,
                                   kind, scope, epistemic_status, freshness_status, authored_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      claim.project_id,
      claim.claim_revision_id,
      claim.claim_id,
      claim.task_id,
      claim.question_id,
      claim.statement,
      claim.kind,
      JSON.stringify(claim.scope),
      claim.epistemic_status,
      claim.freshness_status,
      claim.authored_by,
      createdAt,
    );
  });
  return claim;
}

export async function registerEvidenceLink(
  db: DatabaseSync,
  claim: ClaimRevision,
  anchors: readonly EvidenceAnchor[],
  relation: EvidenceRelation,
): Promise<EvidenceLinkRevision> {
  const link = createEvidenceLink(claim, anchors, relation, {
    evidence_link_revision_id: generateId('elr'),
    created_at: nowIso(),
  });
  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO evidence_link_revision (project_id, evidence_link_revision_id, claim_revision_id, anchor_ids,
                                           relation, review_method, authored_by, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      link.project_id,
      link.evidence_link_revision_id,
      link.claim_revision_id,
      JSON.stringify(link.anchor_ids),
      link.relation,
      link.authored_by,
      link.created_at,
    );
  });
  return link;
}

/** 写入推断依赖：先经 addClaimDependency（项目、自引用、重复、环检查），返回追加后的集合。 */
export async function registerDependency(
  db: DatabaseSync,
  existing: readonly ClaimDependency[],
  input: {
    project_id: string;
    parent_claim_revision_id: string;
    child_claim_revision_id: string;
    dependency_type: DependencyType;
    rationale: string;
  },
  revisionsById: ReadonlyMap<string, ClaimRevision>,
): Promise<ClaimDependency[]> {
  const dependency: ClaimDependency = {
    claim_dependency_id: generateId('dep'),
    created_at: nowIso(),
    ...input,
  };
  const next = addClaimDependency(existing, dependency, revisionsById);
  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO claim_dependency (project_id, claim_dependency_id, parent_claim_revision_id,
                                     child_claim_revision_id, dependency_type, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      dependency.project_id,
      dependency.claim_dependency_id,
      dependency.parent_claim_revision_id,
      dependency.child_claim_revision_id,
      dependency.dependency_type,
      dependency.rationale,
      dependency.created_at,
    );
  });
  return next;
}

/**
 * 按 §4.3 规则重算结论的 epistemic_status 并写回（只更新状态列；措辞/类型/范围不可原地改）。
 * 先算非推断结论，再按依赖拓扑算推断结论（推断依赖父结论的状态）。返回更新后的结论集合。
 */
export async function refreshEpistemicStatus(
  db: DatabaseSync,
  claims: readonly ClaimRevision[],
  links: readonly EvidenceLinkRevision[],
  anchorsById: ReadonlyMap<string, EvidenceAnchor>,
  reviews: readonly ReviewRecord[],
  dependencies: readonly ClaimDependency[],
): Promise<ClaimRevision[]> {
  const reviewsByLinkId = new Map<string, ReviewRecord[]>();
  for (const review of reviews) {
    const list = reviewsByLinkId.get(review.subject_revision_id) ?? [];
    list.push(review);
    reviewsByLinkId.set(review.subject_revision_id, list);
  }
  const byId = new Map<string, ClaimRevision>(claims.map((c) => [c.claim_revision_id, { ...c }]));
  const compute = (claim: ClaimRevision): void => {
    const status = computeEpistemicStatus(claim, links, anchorsById, reviewsByLinkId, {
      policy: 'model_assisted',
      dependencies,
      revisions_by_id: byId,
    });
    byId.set(claim.claim_revision_id, { ...claim, epistemic_status: status });
  };
  for (const claim of byId.values()) {
    if (claim.kind !== 'inference') {
      compute(claim);
    }
  }
  // 推断可能依赖推断：按“父结论都已计算”的顺序迭代（依赖已由 addClaimDependency 保证无环）。
  const pending = new Set([...byId.values()].filter((c) => c.kind === 'inference').map((c) => c.claim_revision_id));
  while (pending.size > 0) {
    let progressed = false;
    for (const id of [...pending]) {
      const parents = dependencies.filter((d) => d.child_claim_revision_id === id).map((d) => d.parent_claim_revision_id);
      if (parents.every((p) => !pending.has(p))) {
        compute(byId.get(id) as ClaimRevision);
        pending.delete(id);
        progressed = true;
      }
    }
    if (!progressed) {
      break;
    }
  }
  const result = [...byId.values()];
  await withTransaction(db, () => {
    const stmt = db.prepare(
      'UPDATE claim_revision SET epistemic_status = ? WHERE project_id = ? AND claim_revision_id = ?',
    );
    for (const claim of result) {
      stmt.run(claim.epistemic_status, claim.project_id, claim.claim_revision_id);
    }
  });
  return result;
}

// ---------------------------------------------------------------------------
// 快照与报告修订
// ---------------------------------------------------------------------------

export async function saveSnapshot(db: DatabaseSync, snapshot: ResearchSnapshot): Promise<void> {
  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO research_snapshot (project_id, snapshot_id, task_id, state, task_spec_revision, question_ids,
                                      source_version_ids, parse_revision_ids, claim_revision_ids,
                                      evidence_link_revision_ids, review_record_ids, claim_dependency_ids,
                                      retrieval_config, validation_policy_id, policy_epoch,
                                      sealed_manifest_hash, sealed_at, revoked_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (project_id, snapshot_id) DO UPDATE SET
         state = excluded.state, sealed_manifest_hash = excluded.sealed_manifest_hash,
         sealed_at = excluded.sealed_at, revoked_reason = excluded.revoked_reason`,
    ).run(
      snapshot.project_id,
      snapshot.snapshot_id,
      snapshot.task_id,
      snapshot.state,
      snapshot.task_spec_revision,
      JSON.stringify(snapshot.question_ids),
      JSON.stringify(snapshot.source_version_ids),
      JSON.stringify(snapshot.parse_revision_ids),
      JSON.stringify(snapshot.claim_revision_ids),
      JSON.stringify(snapshot.evidence_link_revision_ids),
      JSON.stringify(snapshot.review_record_ids),
      JSON.stringify(snapshot.claim_dependency_ids),
      snapshot.retrieval_config === undefined ? null : JSON.stringify(snapshot.retrieval_config),
      snapshot.validation_policy_id,
      snapshot.policy_epoch,
      snapshot.sealed_manifest_hash ?? null,
      snapshot.sealed_at ?? null,
      snapshot.revoked_reason ?? null,
    );
  });
}

export async function saveReportRevision(
  db: DatabaseSync,
  revision: ReportRevision,
  manifest: CitationManifest,
): Promise<void> {
  await withTransaction(db, () => {
    db.prepare(
      `INSERT INTO report_revision (project_id, report_revision_id, snapshot_id, tree_hash, citation_manifest_hash,
                                    artifact_hash, validation_policy_id, validation_run_id, delivery_status,
                                    review_level)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      revision.project_id,
      revision.report_revision_id,
      revision.snapshot_id,
      revision.tree_hash,
      revision.citation_manifest_hash,
      revision.artifact_hash ?? null,
      revision.validation_policy_id,
      revision.delivery_status,
      revision.review_level,
    );
    const stmt = db.prepare(
      `INSERT INTO citation_manifest_entry (project_id, report_revision_id, number, claim_revision_id,
                                            evidence_link_revision_ids, anchor_ids, source_version_ids)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const entry of manifest.entries) {
      stmt.run(
        revision.project_id,
        revision.report_revision_id,
        entry.number,
        entry.claim_revision_id,
        JSON.stringify(entry.evidence_link_revision_ids),
        JSON.stringify(entry.anchor_ids),
        JSON.stringify(entry.source_version_ids),
      );
    }
  });
}
