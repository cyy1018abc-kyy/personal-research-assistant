// 研究快照封存（v0.2 §5.1，docs/contracts/object-dictionary.md §3.1）：
// 快照固定 task_spec_revision、问题清单、资料集成员及 SourceVersion/ParseRevision 集合、
// 选中 ClaimRevision、EvidenceLinkRevision、ReviewRecord、推断依赖、检索配置、验证政策与 policy_epoch。
// 快照有 draft、sealed、revoked 三种状态；seal 时检查关系完整性，生成确定性 manifest hash。
//
// 确定性序列化（§5.1）："明确排序对象键、按约定排序集合，拒绝 NaN 和无效 Unicode"。
// 本实现：引用集合先经 sortIds（UTF-16 code unit 升序）排序，再由 canonicalJsonStringify
// 递归排序对象键后 stableHash；相同内容、不同键插入顺序得到相同 sealed_manifest_hash。
// sealed_at 是封存时刻的记录，不参与 manifest hash（hash 只绑定快照内容，
// 使同一内容重复封存可复核出相同身份）。
//
// 完整性检查（seal 时，§10"snapshot.seal 全链核对"）：
//   - 快照引用的每个 id 在 registry 中存在且 project_id 一致；
//   - anchor 的 source_version_id / parse_revision_id ∈ 快照集合，且 parse_revision
//     确实属于该 source_version（版本链一致）；
//   - link 的 claim ∈ 快照、anchor_ids 全部可解析且链一致；
//   - 依赖图无环（复用 dependencies.ts 的 DFS）且端点 ∈ 快照结论集合；
//   - kind='inference' 的结论必须有依赖（child 端指向它）且推导说明（依赖 rationale）非空
//     （§4.2：inference 必须依赖已有结论修订；§4.3 表：前提、推导说明和依赖均完整）。
//
// 失败一律抛 ResearchCoreError（code=VALIDATION_BLOCKED，details.reason 区分原因）；
// 状态机违规（draft 才能 seal、sealed 才能 revoke）同样为 VALIDATION_BLOCKED（reason='invalid_state'）。
// 全部为纯函数：不修改入参，返回新的快照对象；registry 由调用方（Wave 3 服务层）从存储层构建。

import { ResearchCoreError, VALIDATION_BLOCKED } from './errors.ts';
import type {
  ClaimDependency,
  ClaimRevision,
  EvidenceAnchor,
  EvidenceLinkRevision,
  ResearchSnapshot,
  ReviewRecord,
} from './types.ts';
import { assertIso8601Timestamp, canonicalJsonStringify, sortIds, stableHash } from './canonical.ts';
import { hasClaimDependencyCycle } from './dependencies.ts';

// ---------------------------------------------------------------------------
// 封存用的注册表（由调用方从存储层构建；本模块不接数据库）
// ---------------------------------------------------------------------------

/** 资料集成员的最小记录：存在性与项目归属核对所需。 */
export interface SourceVersionRecord {
  source_version_id: string;
  project_id: string;
}

/** 解析修订的最小记录：版本链核对（parse_revision 属于哪个 source_version）所需。 */
export interface ParseRevisionRecord {
  parse_revision_id: string;
  project_id: string;
  source_version_id: string;
}

/** sealSnapshot 的关系完整性检查所依赖的只读索引。 */
export interface SnapshotRegistry {
  source_versions_by_id: ReadonlyMap<string, SourceVersionRecord>;
  parse_revisions_by_id: ReadonlyMap<string, ParseRevisionRecord>;
  claims_by_id: ReadonlyMap<string, ClaimRevision>;
  evidence_links_by_id: ReadonlyMap<string, EvidenceLinkRevision>;
  anchors_by_id: ReadonlyMap<string, EvidenceAnchor>;
  review_records_by_id: ReadonlyMap<string, ReviewRecord>;
  claim_dependencies_by_id: ReadonlyMap<string, ClaimDependency>;
}

export interface SealOptions {
  /** 封存时刻（ISO-8601），由调用方（服务层）给定；缺省则不写 sealed_at。 */
  sealed_at?: string;
}

/** 参与 manifest hash 的确定性载荷：引用集合按约定排序后的快照固定内容（§5.1）。 */
export interface SnapshotManifest {
  snapshot_id: string;
  project_id: string;
  task_id: string;
  task_spec_revision: string;
  question_ids: string[];
  source_version_ids: string[];
  parse_revision_ids: string[];
  claim_revision_ids: string[];
  evidence_link_revision_ids: string[];
  review_record_ids: string[];
  claim_dependency_ids: string[];
  retrieval_config: Record<string, string | number | boolean>;
  validation_policy_id: string;
  policy_epoch: string;
}

/** 从快照构建确定性 manifest 载荷：引用集合经 sortIds 排序（§5.1"按约定排序集合"）。 */
export function buildSnapshotManifest(draft: ResearchSnapshot): SnapshotManifest {
  return {
    snapshot_id: draft.snapshot_id,
    project_id: draft.project_id,
    task_id: draft.task_id,
    task_spec_revision: draft.task_spec_revision,
    question_ids: sortIds(draft.question_ids),
    source_version_ids: sortIds(draft.source_version_ids),
    parse_revision_ids: sortIds(draft.parse_revision_ids),
    claim_revision_ids: sortIds(draft.claim_revision_ids),
    evidence_link_revision_ids: sortIds(draft.evidence_link_revision_ids),
    review_record_ids: sortIds(draft.review_record_ids),
    claim_dependency_ids: sortIds(draft.claim_dependency_ids),
    retrieval_config: draft.retrieval_config ?? {},
    validation_policy_id: draft.validation_policy_id,
    policy_epoch: draft.policy_epoch,
  };
}

/** 校验 id 集合：全部为非空字符串且无重复（确定性 manifest 不允许重复成员）。 */
function checkIdCollection(ids: readonly string[], field: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string') {
      throw new ResearchCoreError(VALIDATION_BLOCKED, `快照字段 ${field} 的元素必须是字符串`, {
        details: { reason: 'snapshot_ids_invalid', field },
      });
    }
    if (id.length === 0) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, `快照字段 ${field} 含空 id`, {
        details: { reason: 'empty_id', field },
      });
    }
    if (seen.has(id)) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, `快照字段 ${field} 含重复 id`, {
        details: { reason: 'duplicate_id', field, id },
      });
    }
    seen.add(id);
  }
}

/** 要求对象存在且 project_id 一致；失败抛 VALIDATION_BLOCKED。 */
function requireProjectMatch(
  exists: boolean,
  projectMatches: boolean,
  id: string,
  field: string,
): void {
  if (!exists) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `快照引用的 ${field} 不存在`, {
      details: { reason: `${field}_not_found`, id, field },
    });
  }
  if (!projectMatches) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `快照引用的 ${field} 不属于快照项目`, {
      details: { reason: 'project_mismatch', id, field },
    });
  }
}

/**
 * 封存快照（§5.1 snapshot.seal）：
 *   - 仅 draft 可 seal（否则 VALIDATION_BLOCKED reason='invalid_state'）；
 *   - 已带 sealed_manifest_hash 的对象视为被篡改的状态，拒绝封存
 *     （reason='snapshot_already_sealed'；seal 只发生在 draft 上）；
 *   - 完整性检查通过后，引用集合先按约定排序（sortIds）再 canonical 序列化 →
 *     stableHash → sealed_manifest_hash；sealed_at（可选，ISO-8601）另存、不参与 hash。
 * 返回新的 sealed 快照对象；入参不被修改。
 */
export function sealSnapshot(
  draft: ResearchSnapshot,
  registry: SnapshotRegistry,
  options: SealOptions = {},
): ResearchSnapshot {
  if (draft.state !== 'draft') {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '仅 draft 状态的快照可以 seal', {
      details: { reason: 'invalid_state', state: draft.state, snapshot_id: draft.snapshot_id },
    });
  }
  if (draft.sealed_manifest_hash !== undefined || draft.sealed_at !== undefined) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, 'draft 快照不应携带封存字段，拒绝封存可疑状态', {
      details: { reason: 'snapshot_already_sealed', snapshot_id: draft.snapshot_id },
    });
  }

  // 基本字段非空（§5.1 固定内容）。
  const requiredFields: readonly (keyof ResearchSnapshot)[] = [
    'snapshot_id',
    'project_id',
    'task_id',
    'task_spec_revision',
    'validation_policy_id',
    'policy_epoch',
  ];
  for (const field of requiredFields) {
    const value = draft[field];
    if (typeof value !== 'string' || value.length === 0) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, `快照缺少必填字段 ${String(field)}`, {
        details: { reason: 'snapshot_fields_missing', field: String(field) },
      });
    }
  }

  // 引用集合：非空字符串、无重复。
  const idFields: readonly { field: keyof ResearchSnapshot; ids: readonly string[] }[] = [
    { field: 'question_ids', ids: draft.question_ids },
    { field: 'source_version_ids', ids: draft.source_version_ids },
    { field: 'parse_revision_ids', ids: draft.parse_revision_ids },
    { field: 'claim_revision_ids', ids: draft.claim_revision_ids },
    { field: 'evidence_link_revision_ids', ids: draft.evidence_link_revision_ids },
    { field: 'review_record_ids', ids: draft.review_record_ids },
    { field: 'claim_dependency_ids', ids: draft.claim_dependency_ids },
  ];
  for (const { field, ids } of idFields) {
    checkIdCollection(ids, field);
  }

  // 资料集成员：存在且同项目；解析修订必须属于快照内的某个内容版本（版本链一致）。
  for (const sourceVersionId of draft.source_version_ids) {
    const record = registry.source_versions_by_id.get(sourceVersionId);
    requireProjectMatch(record !== undefined, record?.project_id === draft.project_id, sourceVersionId, 'source_version');
  }
  for (const parseRevisionId of draft.parse_revision_ids) {
    const record = registry.parse_revisions_by_id.get(parseRevisionId);
    requireProjectMatch(record !== undefined, record?.project_id === draft.project_id, parseRevisionId, 'parse_revision');
    if (record !== undefined && !draft.source_version_ids.includes(record.source_version_id)) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, '解析修订所属的内容版本不在快照资料集内', {
        details: {
          reason: 'parse_revision_source_not_in_snapshot',
          parse_revision_id: parseRevisionId,
          source_version_id: record.source_version_id,
        },
      });
    }
  }

  // 结论修订：存在、同项目、且属于本任务的快照（task/question 范围一致）。
  for (const claimRevisionId of draft.claim_revision_ids) {
    const claim = registry.claims_by_id.get(claimRevisionId);
    requireProjectMatch(claim !== undefined, claim?.project_id === draft.project_id, claimRevisionId, 'claim');
    if (claim !== undefined) {
      if (claim.task_id !== draft.task_id) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '结论修订所属任务与快照不一致', {
          details: {
            reason: 'claim_task_mismatch',
            claim_revision_id: claimRevisionId,
            claim_task_id: claim.task_id,
          },
        });
      }
      if (!draft.question_ids.includes(claim.question_id)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '结论修订回答的子问题不在快照问题清单内', {
          details: {
            reason: 'claim_question_not_in_snapshot',
            claim_revision_id: claimRevisionId,
            question_id: claim.question_id,
          },
        });
      }
    }
  }

  // 证据关系修订：存在、同项目、绑定的结论 ∈ 快照。
  for (const linkId of draft.evidence_link_revision_ids) {
    const link = registry.evidence_links_by_id.get(linkId);
    requireProjectMatch(link !== undefined, link?.project_id === draft.project_id, linkId, 'evidence_link');
    if (link !== undefined && !draft.claim_revision_ids.includes(link.claim_revision_id)) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, '证据关系修订绑定的结论修订不在快照内', {
        details: {
          reason: 'link_claim_not_in_snapshot',
          evidence_link_revision_id: linkId,
          claim_revision_id: link.claim_revision_id,
        },
      });
    }
  }

  // 复核记录：存在、同项目、被复核对象 ∈ 快照对应集合。
  for (const reviewId of draft.review_record_ids) {
    const review = registry.review_records_by_id.get(reviewId);
    requireProjectMatch(review !== undefined, review?.project_id === draft.project_id, reviewId, 'review_record');
    if (review !== undefined) {
      const inSnapshot = (() => {
        switch (review.subject_type) {
          case 'evidence_link_revision':
            return draft.evidence_link_revision_ids.includes(review.subject_revision_id);
          case 'claim_revision':
            return draft.claim_revision_ids.includes(review.subject_revision_id);
          default:
            return false; // report_revision 不属于研究快照的范围
        }
      })();
      if (!inSnapshot) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '复核记录的被复核对象不在快照对应集合内', {
          details: {
            reason: 'review_subject_not_in_snapshot',
            review_record_id: reviewId,
            subject_revision_id: review.subject_revision_id,
          },
        });
      }
    }
  }

  // 推断依赖：存在、同项目、端点 ∈ 快照结论集合；依赖图无环（§4.4 / A13）。
  const snapshotDependencies: ClaimDependency[] = [];
  for (const dependencyId of draft.claim_dependency_ids) {
    const dependency = registry.claim_dependencies_by_id.get(dependencyId);
    requireProjectMatch(
      dependency !== undefined,
      dependency?.project_id === draft.project_id,
      dependencyId,
      'claim_dependency',
    );
    if (dependency !== undefined) {
      if (
        !draft.claim_revision_ids.includes(dependency.parent_claim_revision_id) ||
        !draft.claim_revision_ids.includes(dependency.child_claim_revision_id)
      ) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '推断依赖的端点不在快照结论集合内', {
          details: {
            reason: 'dependency_endpoint_not_in_snapshot',
            claim_dependency_id: dependencyId,
            parent_claim_revision_id: dependency.parent_claim_revision_id,
            child_claim_revision_id: dependency.child_claim_revision_id,
          },
        });
      }
      snapshotDependencies.push(dependency);
    }
  }
  if (hasClaimDependencyCycle(snapshotDependencies)) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '快照内的推断依赖图存在环（A13）', {
      details: { reason: 'dependency_cycle_in_snapshot' },
    });
  }

  // 锚点链一致：每个链接的每个锚点存在、同项目、其 source_version/parse_revision ∈ 快照，
  // 且 parse_revision 确实属于该 source_version（§10：一个 anchor 的版本、解析、block 属于同一条链）。
  for (const linkId of draft.evidence_link_revision_ids) {
    const link = registry.evidence_links_by_id.get(linkId);
    if (link === undefined) {
      continue; // 已在上面报错
    }
    if (link.anchor_ids.length === 0) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, '快照内的证据关系修订没有任何锚点', {
        details: { reason: 'link_has_no_anchors', evidence_link_revision_id: linkId },
      });
    }
    for (const anchorId of link.anchor_ids) {
      const anchor = registry.anchors_by_id.get(anchorId);
      requireProjectMatch(anchor !== undefined, anchor?.project_id === draft.project_id, anchorId, 'anchor');
      if (anchor === undefined) {
        continue;
      }
      if (!draft.source_version_ids.includes(anchor.source_version_id)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '锚点的内容版本不在快照资料集内', {
          details: {
            reason: 'anchor_source_version_not_in_snapshot',
            anchor_id: anchorId,
            source_version_id: anchor.source_version_id,
          },
        });
      }
      if (!draft.parse_revision_ids.includes(anchor.parse_revision_id)) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '锚点的解析修订不在快照内', {
          details: {
            reason: 'anchor_parse_revision_not_in_snapshot',
            anchor_id: anchorId,
            parse_revision_id: anchor.parse_revision_id,
          },
        });
      }
      const parseRecord = registry.parse_revisions_by_id.get(anchor.parse_revision_id);
      if (parseRecord === undefined || parseRecord.source_version_id !== anchor.source_version_id) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '锚点的解析修订不属于其声称的内容版本（版本链不一致）', {
          details: {
            reason: 'anchor_parse_chain_mismatch',
            anchor_id: anchorId,
            source_version_id: anchor.source_version_id,
            parse_revision_id: anchor.parse_revision_id,
          },
        });
      }
    }
  }

  // inference 结论必须有依赖且推导说明非空（§4.2 / §4.3 表 derived 行）。
  for (const claimRevisionId of draft.claim_revision_ids) {
    const claim = registry.claims_by_id.get(claimRevisionId);
    if (claim?.kind !== 'inference') {
      continue;
    }
    const ownDependencies = snapshotDependencies.filter(
      (dependency) => dependency.child_claim_revision_id === claimRevisionId,
    );
    if (ownDependencies.length === 0) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, 'kind=inference 的结论在快照内没有任何前提依赖', {
        details: { reason: 'inference_missing_dependency', claim_revision_id: claimRevisionId },
      });
    }
    for (const dependency of ownDependencies) {
      if (typeof dependency.rationale !== 'string' || dependency.rationale.trim().length === 0) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '推断依赖缺少推导说明（前提、推导说明和依赖必须均完整）', {
          details: {
            reason: 'inference_rationale_empty',
            claim_revision_id: claimRevisionId,
            claim_dependency_id: dependency.claim_dependency_id,
          },
        });
      }
    }
  }

  // 确定性封存：引用集合排序 → canonical 序列化（对象键排序、拒绝 NaN/无效 Unicode）→ stableHash。
  const manifest = buildSnapshotManifest(draft);
  const manifestHash = stableHash(manifest);

  if (options.sealed_at !== undefined) {
    assertIso8601Timestamp(options.sealed_at, 'sealed_at');
  }

  const { revoked_reason: _stripped, ...rest } = draft;
  const sealed: ResearchSnapshot = {
    ...rest,
    state: 'sealed',
    sealed_manifest_hash: manifestHash,
  };
  if (options.sealed_at !== undefined) {
    sealed.sealed_at = options.sealed_at;
  }
  return sealed;
}

/**
 * 撤销快照（§5.1 / D09 / A18）：资料删除、权限撤回可将旧快照标记 revoked，
 * 并禁止通过旧报告接口继续读取相关内容。
 * 仅 sealed 可 revoke（draft/revoked → VALIDATION_BLOCKED reason='invalid_state'）；
 * reason 必须非空（'empty_revoked_reason'）。返回新的 revoked 快照对象，入参不被修改。
 */
export function revokeSnapshot(sealed: ResearchSnapshot, reason: string): ResearchSnapshot {
  if (sealed.state !== 'sealed') {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '仅 sealed 状态的快照可以 revoke', {
      details: { reason: 'invalid_state', state: sealed.state, snapshot_id: sealed.snapshot_id },
    });
  }
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '撤销快照必须说明原因', {
      details: { reason: 'empty_revoked_reason', snapshot_id: sealed.snapshot_id },
    });
  }
  return { ...sealed, state: 'revoked', revoked_reason: reason };
}

/**
 * manifest 载荷的确定性序列化文本（§5.1）——供调用方核对与调试；
 * sealed_manifest_hash 即 stableHash(canonicalJsonStringify(buildSnapshotManifest(draft)))。
 */
export function canonicalManifestText(draft: ResearchSnapshot): string {
  return canonicalJsonStringify(buildSnapshotManifest(draft));
}
