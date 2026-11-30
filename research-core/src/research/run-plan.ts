// 研究计划执行器（端到端最小切片）：
//   资料文件 → 解析与摄入 → 按引文登记锚点 → 结论/证据关系/依赖 → 状态重算
//   → 快照封存 → 报告树校验 → 引用清单 → Markdown 渲染与产物保存 → 产物复核。
//
// ResearchPlan 是“候选结论”的输入格式：今天由人或测试夹具手写，之后由模型产出。
// 执行器负责把它变成可追溯的记录；模型/人只提供措辞、类型、逐字引文与依赖，
// 不提供任何 ID、span、hash 或状态。
//
// 本切片不包含：授权与 policy_epoch 校验、operations 幂等/恢复、语义复核（V2/V3）、检索。
// 因此产出的报告始终是 delivery_status='draft'。

import { readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { stableHash } from '../canonical.ts';
import { putContentObject } from '../content.ts';
import { ResearchCoreError, VALIDATION_BLOCKED } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import { extractMarkdownSection, MARKDOWN_NORMALIZER_VERSION, MARKDOWN_PARSER_BUILD, parseMarkdown } from '../parse/markdown.ts';
import { composeReportRevision, buildCitationManifest, validateReportTree } from '../report.ts';
import { renderReportMarkdown, type SourceLabel } from '../render/markdown.ts';
import { sealSnapshot } from '../snapshot.ts';
import { createCorpus, createProject, ingestSource } from '../sources.ts';
import type {
  ClaimDependency,
  ClaimKind,
  ClaimRevision,
  ClaimScope,
  DependencyType,
  EvidenceAnchor,
  EvidenceLinkRevision,
  EvidenceRelation,
  ReportNode,
  ReportTree,
  ResearchSnapshot,
  TableCell,
  ValidationFinding,
} from '../types.ts';
import { checkReportArtifact } from './check.ts';
import {
  createTask,
  generateId,
  getBlock,
  getPolicyEpoch,
  refreshEpistemicStatus,
  registerAnchor,
  registerClaim,
  registerDependency,
  registerEvidenceLink,
  saveReportRevision,
  saveSnapshot,
  sectionHeadingFor,
  setTaskStatus,
} from './store.ts';

// ---------------------------------------------------------------------------
// 计划格式
// ---------------------------------------------------------------------------

export interface PlanSource {
  /** 计划内引用名，如 “A”。 */
  key: string;
  title: string;
  /** 相对计划文件的路径（Markdown / 纯文本）。 */
  path: string;
  /** 可选：只取文件中以该标题开头的一节。 */
  section?: string;
}

export interface PlanEvidence {
  source: string;
  /** 逐字引文，必须在该资料中恰好出现一次。 */
  quote: string;
  relation?: EvidenceRelation;
}

export interface PlanClaim {
  key: string;
  question: string;
  kind: ClaimKind;
  statement: string;
  scope?: ClaimScope;
  evidence?: PlanEvidence[];
  depends_on?: { claim: string; type?: DependencyType; rationale: string }[];
}

export type PlanOutlineItem =
  | { heading: string }
  | { text: string }
  | { claim: string }
  | { gap: string; reason: string }
  | { conflict: string[] }
  | {
      table: {
        caption?: string;
        columns: { key: string; label: string }[];
        rows: { [columnKey: string]: string | { value: string; claim: string } }[];
      };
    };

export interface ResearchPlan {
  title: string;
  /** 候选结论的产生方式，写入 authored_by（如 “fixture:starter@1” 或某个模型构建）。 */
  authored_by: string;
  questions: { id: string; text: string }[];
  sources: PlanSource[];
  claims: PlanClaim[];
  outline: PlanOutlineItem[];
}

export interface RunPlanResult {
  project_id: string;
  task_id: string;
  snapshot: ResearchSnapshot;
  report_revision_id: string;
  artifact_object_id: string;
  markdown: string;
  findings: ValidationFinding[];
  counts: { sources: number; blocks: number; claims: number; anchors: number; citations: number };
}

function planError(message: string, details: Record<string, unknown> = {}): ResearchCoreError {
  return new ResearchCoreError(VALIDATION_BLOCKED, message, { details: { reason: 'invalid_plan', ...details } });
}

/** 读取计划文件；资料路径相对计划文件所在目录解析。 */
export function loadPlan(planPath: string): { plan: ResearchPlan; baseDir: string } {
  const plan = JSON.parse(readFileSync(planPath, 'utf8')) as ResearchPlan;
  return { plan, baseDir: dirname(resolve(planPath)) };
}

// ---------------------------------------------------------------------------
// 执行
// ---------------------------------------------------------------------------

export async function runPlan(
  db: DatabaseSync,
  objectsRoot: string,
  plan: ResearchPlan,
  baseDir: string,
): Promise<RunPlanResult> {
  const questionIds = new Set(plan.questions.map((q) => q.id));
  const sourceKeys = new Set(plan.sources.map((s) => s.key));
  const claimKeys = new Set(plan.claims.map((c) => c.key));
  if (claimKeys.size !== plan.claims.length) {
    throw planError('结论 key 重复');
  }
  for (const claim of plan.claims) {
    if (!questionIds.has(claim.question)) {
      throw planError(`结论 ${claim.key} 引用了未声明的问题 ${claim.question}`);
    }
    for (const ev of claim.evidence ?? []) {
      if (!sourceKeys.has(ev.source)) {
        throw planError(`结论 ${claim.key} 引用了未声明的资料 ${ev.source}`);
      }
    }
    for (const dep of claim.depends_on ?? []) {
      if (!claimKeys.has(dep.claim)) {
        throw planError(`结论 ${claim.key} 依赖未声明的结论 ${dep.claim}`);
      }
    }
  }

  // -- 项目与资料 -------------------------------------------------------------
  const project = createProject(db, {});
  const projectId = project.project_id;
  await createCorpus(db, { project_id: projectId, name: plan.title });
  const taskId = await createTask(db, projectId);

  const parseRevisionBySource = new Map<string, string>();
  const sourceLabels = new Map<string, SourceLabel>();
  const sourceVersionIds: string[] = [];
  const parseRevisionIds: string[] = [];
  let blockCount = 0;
  for (const src of plan.sources) {
    const filePath = resolve(baseDir, src.path);
    const raw = readFileSync(filePath, 'utf8');
    const text = src.section ? extractMarkdownSection(raw, src.section) : raw;
    const parsed = parseMarkdown(text);
    const relPath = relative(baseDir, filePath).split('\\').join('/');
    const result = await ingestSource(db, objectsRoot, {
      project_id: projectId,
      canonical_uri: `file:${relPath}${src.section ? `#${encodeURIComponent(src.section)}` : ''}`,
      origin_type: 'local_file',
      bytes: new TextEncoder().encode(parsed.normalized),
      media_type: 'text/markdown',
      parser_build: MARKDOWN_PARSER_BUILD,
      normalizer_version: MARKDOWN_NORMALIZER_VERSION,
      config_hash: sha256Hex(stableHash({ section: src.section ?? null })),
      quality: 1,
      blocks: parsed.blocks,
    });
    blockCount += result.block_ids.length;
    parseRevisionBySource.set(src.key, result.parse_revision_id);
    sourceVersionIds.push(result.source_version_id);
    parseRevisionIds.push(result.parse_revision_id);
    const versionLabel = (
      db
        .prepare('SELECT version_label FROM source_version WHERE project_id = ? AND source_version_id = ?')
        .get(projectId, result.source_version_id) as { version_label: string }
    ).version_label;
    sourceLabels.set(result.source_version_id, { label: src.key, title: src.title, version_label: versionLabel });
  }

  // -- 结论、锚点、证据关系 ----------------------------------------------------
  let claims: ClaimRevision[] = [];
  const claimByKey = new Map<string, ClaimRevision>();
  const anchorsById = new Map<string, EvidenceAnchor>();
  const anchorSections = new Map<string, string | null>();
  const links: EvidenceLinkRevision[] = [];
  const linksByClaimKey = new Map<string, EvidenceLinkRevision[]>();

  for (const pc of plan.claims) {
    const claim = await registerClaim(db, {
      project_id: projectId,
      task_id: taskId,
      question_id: pc.question,
      statement: pc.statement,
      kind: pc.kind,
      scope: pc.scope,
      authored_by: plan.authored_by,
    });
    claims.push(claim);
    claimByKey.set(pc.key, claim);

    // 同一关系的引文合并为一条证据关系。
    const byRelation = new Map<EvidenceRelation, EvidenceAnchor[]>();
    for (const ev of pc.evidence ?? []) {
      const anchor = await registerAnchor(db, {
        project_id: projectId,
        parse_revision_id: parseRevisionBySource.get(ev.source) as string,
        quote: ev.quote,
      });
      anchorsById.set(anchor.anchor_id, anchor);
      anchorSections.set(anchor.anchor_id, sectionHeadingFor(db, getBlock(db, projectId, anchor.block_id)!));
      const relation = ev.relation ?? 'supports';
      byRelation.set(relation, [...(byRelation.get(relation) ?? []), anchor]);
    }
    const own: EvidenceLinkRevision[] = [];
    for (const [relation, anchors] of byRelation) {
      const link = await registerEvidenceLink(db, claim, anchors, relation);
      links.push(link);
      own.push(link);
    }
    linksByClaimKey.set(pc.key, own);
  }

  // -- 推断依赖 ---------------------------------------------------------------
  let dependencies: ClaimDependency[] = [];
  const revisionsById = new Map(claims.map((c) => [c.claim_revision_id, c]));
  for (const pc of plan.claims) {
    for (const dep of pc.depends_on ?? []) {
      dependencies = await registerDependency(
        db,
        dependencies,
        {
          project_id: projectId,
          parent_claim_revision_id: claimByKey.get(dep.claim)!.claim_revision_id,
          child_claim_revision_id: claimByKey.get(pc.key)!.claim_revision_id,
          dependency_type: dep.type ?? 'premise',
          rationale: dep.rationale,
        },
        revisionsById,
      );
    }
  }

  // -- 状态重算（本切片没有复核记录，结论保持“待复核”）--------------------------
  claims = await refreshEpistemicStatus(db, claims, links, anchorsById, [], dependencies);
  const claimsById = new Map(claims.map((c) => [c.claim_revision_id, c]));
  for (const [key, claim] of claimByKey) {
    claimByKey.set(key, claimsById.get(claim.claim_revision_id)!);
  }

  // -- 快照封存 ---------------------------------------------------------------
  const draft: ResearchSnapshot = {
    snapshot_id: generateId('snap'),
    project_id: projectId,
    task_id: taskId,
    state: 'draft',
    task_spec_revision: '1',
    question_ids: plan.questions.map((q) => q.id),
    source_version_ids: sourceVersionIds,
    parse_revision_ids: parseRevisionIds,
    claim_revision_ids: claims.map((c) => c.claim_revision_id),
    evidence_link_revision_ids: links.map((l) => l.evidence_link_revision_id),
    review_record_ids: [],
    claim_dependency_ids: dependencies.map((d) => d.claim_dependency_id),
    validation_policy_id: 'exploratory@1',
    policy_epoch: getPolicyEpoch(db, projectId),
  };
  const parseRows = parseRevisionIds.map(
    (id) =>
      db
        .prepare('SELECT parse_revision_id, project_id, source_version_id FROM parse_revision WHERE project_id = ? AND parse_revision_id = ?')
        .get(projectId, id) as { parse_revision_id: string; project_id: string; source_version_id: string },
  );
  const snapshot = sealSnapshot(
    draft,
    {
      source_versions_by_id: new Map(sourceVersionIds.map((id) => [id, { source_version_id: id, project_id: projectId }])),
      parse_revisions_by_id: new Map(parseRows.map((r) => [r.parse_revision_id, r])),
      claims_by_id: claimsById,
      evidence_links_by_id: new Map(links.map((l) => [l.evidence_link_revision_id, l])),
      anchors_by_id: anchorsById,
      review_records_by_id: new Map(),
      claim_dependencies_by_id: new Map(dependencies.map((d) => [d.claim_dependency_id, d])),
    },
    { sealed_at: new Date().toISOString() },
  );
  await saveSnapshot(db, snapshot);

  // -- 报告树 -----------------------------------------------------------------
  const tree = buildTree(plan, snapshot.snapshot_id, claimByKey, linksByClaimKey, dependencies);
  const index = {
    claims_by_id: claimsById,
    evidence_links_by_id: new Map(links.map((l) => [l.evidence_link_revision_id, l])),
    anchors_by_id: anchorsById,
    claim_dependencies_by_id: new Map(dependencies.map((d) => [d.claim_dependency_id, d])),
  };
  const treeFindings = validateReportTree(tree, snapshot, index);
  if (treeFindings.length > 0) {
    await setTaskStatus(db, projectId, taskId, 'Failed');
    throw new ResearchCoreError(VALIDATION_BLOCKED, `报告树未通过结构检查：${treeFindings.map((f) => f.message).join('；')}`, {
      details: { reason: 'report_tree_invalid', findings: treeFindings.length },
    });
  }

  const reportRevisionId = generateId('rr');
  const manifest = buildCitationManifest(tree, reportRevisionId, index);
  const revision = composeReportRevision(tree, manifest, {
    report_revision_id: reportRevisionId,
    project_id: projectId,
    validation_policy_id: snapshot.validation_policy_id,
    review_level: 'model_assisted',
  });

  const markdown = renderReportMarkdown(tree, manifest, {
    title: plan.title,
    claims_by_id: claimsById,
    evidence_links_by_id: index.evidence_links_by_id,
    anchors_by_id: anchorsById,
    dependencies,
    sources: sourceLabels,
    anchor_sections: anchorSections,
    questions: new Map(plan.questions.map((q) => [q.id, q.text])),
    delivery_status: revision.delivery_status,
    review_level: revision.review_level,
    report_revision_id: reportRevisionId,
    snapshot_manifest_hash: snapshot.sealed_manifest_hash as string,
  });
  const artifact = await putContentObject(db, objectsRoot, projectId, new TextEncoder().encode(markdown), 'text/markdown');
  revision.artifact_hash = artifact.sha256;
  await saveReportRevision(db, revision, manifest);

  // -- 复核 -------------------------------------------------------------------
  await setTaskStatus(db, projectId, taskId, 'Checking');
  const findings = checkReportArtifact(db, { project_id: projectId, revision, tree, manifest, snapshot, markdown });
  await setTaskStatus(db, projectId, taskId, findings.length === 0 ? 'Done' : 'Failed');

  return {
    project_id: projectId,
    task_id: taskId,
    snapshot,
    report_revision_id: reportRevisionId,
    artifact_object_id: artifact.object_id,
    markdown,
    findings,
    counts: {
      sources: plan.sources.length,
      blocks: blockCount,
      claims: claims.length,
      anchors: anchorsById.size,
      citations: manifest.entries.length,
    },
  };
}

function buildTree(
  plan: ResearchPlan,
  snapshotId: string,
  claimByKey: ReadonlyMap<string, ClaimRevision>,
  linksByClaimKey: ReadonlyMap<string, EvidenceLinkRevision[]>,
  dependencies: readonly ClaimDependency[],
): ReportTree {
  const nodes: ReportNode[] = [];
  const nodeId = (): string => `n${nodes.length + 1}`;
  const claimOf = (key: string): ClaimRevision => {
    const claim = claimByKey.get(key);
    if (!claim) {
      throw planError(`大纲引用了未声明的结论 ${key}`);
    }
    return claim;
  };
  const linkIds = (key: string): string[] => (linksByClaimKey.get(key) ?? []).map((l) => l.evidence_link_revision_id);

  for (const item of plan.outline) {
    if ('heading' in item) {
      nodes.push({ node_id: nodeId(), type: 'heading', text: item.heading });
    } else if ('text' in item) {
      nodes.push({ node_id: nodeId(), type: 'connective', text: item.text });
    } else if ('claim' in item) {
      const claim = claimOf(item.claim);
      if (claim.kind === 'inference') {
        nodes.push({
          node_id: nodeId(),
          type: 'inference',
          claim_revision_id: claim.claim_revision_id,
          dependency_ids: dependencies
            .filter((d) => d.child_claim_revision_id === claim.claim_revision_id)
            .map((d) => d.claim_dependency_id),
        });
      } else if (claim.kind === 'recommendation') {
        nodes.push({ node_id: nodeId(), type: 'recommendation', claim_revision_id: claim.claim_revision_id });
      } else {
        nodes.push({
          node_id: nodeId(),
          type: 'fact',
          claim_revision_id: claim.claim_revision_id,
          evidence_link_revision_ids: linkIds(item.claim),
        });
      }
    } else if ('gap' in item) {
      nodes.push({ node_id: nodeId(), type: 'gap', question_id: item.gap, reason: item.reason });
    } else if ('conflict' in item) {
      nodes.push({
        node_id: nodeId(),
        type: 'conflict',
        claim_revision_ids: item.conflict.map((k) => claimOf(k).claim_revision_id),
        evidence_link_revision_ids: item.conflict.flatMap(linkIds),
      });
    } else if ('table' in item) {
      const rows: TableCell[][] = item.table.rows.map((row) =>
        item.table.columns.map((col): TableCell => {
          const value = row[col.key];
          if (value === undefined) {
            return { key: col.key, value: '' };
          }
          if (typeof value === 'string') {
            return { key: col.key, value };
          }
          const claim = claimOf(value.claim);
          return {
            key: col.key,
            value: value.value,
            claim_revision_id: claim.claim_revision_id,
            evidence_link_revision_ids: linkIds(value.claim),
          };
        }),
      );
      nodes.push({ node_id: nodeId(), type: 'table', caption: item.table.caption, columns: item.table.columns, rows });
    } else {
      throw planError('无法识别的大纲条目');
    }
  }
  return { schema_version: '1.0', snapshot_id: snapshotId, nodes };
}
