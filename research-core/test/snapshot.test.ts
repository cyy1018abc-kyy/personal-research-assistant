// 研究快照封存的契约测试（v0.2 §5.1 / docs/contracts/object-dictionary.md §3.1）：
// 确定性 hash（键插入顺序无关）、NaN/孤立代理项拒绝、悬空锚点/链接拒绝、
// inference 缺依赖拒绝、draft 不可 revoke、sealed→revoked 生效（A13/A18 相关）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ResearchCoreError, VALIDATION_BLOCKED } from '../src/errors.ts';
import { sha256Hex } from '../src/hash.ts';
import { stableHash } from '../src/canonical.ts';
import type {
  ClaimDependency,
  ClaimRevision,
  EvidenceAnchor,
  EvidenceLinkRevision,
  ResearchSnapshot,
  ReviewRecord,
} from '../src/types.ts';
import {
  buildSnapshotManifest,
  canonicalManifestText,
  revokeSnapshot,
  sealSnapshot,
  type SnapshotRegistry,
} from '../src/snapshot.ts';

const ISO = '2026-11-27T10:00:00Z';

// ---------------------------------------------------------------------------
// 夹具：一条资料链（sv_1 + parse_1 + anc_1）、一个事实结论（cr_1）、
// 一个推断结论（cr_inf，依赖 cr_1）、一个证据关系（elr_1）、一条复核（rev_1）、一条依赖（dep_1）
// ---------------------------------------------------------------------------

function makeClaim(overrides: Partial<ClaimRevision> = {}): ClaimRevision {
  return {
    claim_id: 'clm_1',
    claim_revision_id: 'cr_1',
    project_id: 'prj_1',
    task_id: 'task_1',
    question_id: 'q_1',
    statement: '组件甲 2.1 支持本地嵌入模型。',
    kind: 'reported_fact',
    scope: { object: '组件甲', version: '2.1' },
    epistemic_status: 'supported',
    freshness_status: 'current_in_scope',
    authored_by: 'writer_v1',
    created_at: ISO,
    ...overrides,
  };
}

function makeInferenceClaim(overrides: Partial<ClaimRevision> = {}): ClaimRevision {
  return makeClaim({
    claim_id: 'clm_inf',
    claim_revision_id: 'cr_inf',
    statement: '组件甲 2.1 满足本地研究助理的嵌入环节要求。',
    kind: 'inference',
    epistemic_status: 'derived',
    ...overrides,
  });
}

function makeAnchor(overrides: Partial<EvidenceAnchor> = {}): EvidenceAnchor {
  const quote = '版本2.1支持本地嵌入模型。';
  return {
    schema_version: '1.0',
    anchor_id: 'anc_1',
    project_id: 'prj_1',
    source_version_id: 'sv_1',
    parse_revision_id: 'parse_1',
    block_id: 'blk_1',
    span: { start: 0, end: 14 },
    quote,
    quote_sha256: sha256Hex(quote),
    locator: { kind: 'text_block', block_ordinal: 0 },
    quality_flags: [],
    ...overrides,
  };
}

function makeLink(overrides: Partial<EvidenceLinkRevision> = {}): EvidenceLinkRevision {
  return {
    evidence_link_revision_id: 'elr_1',
    project_id: 'prj_1',
    claim_revision_id: 'cr_1',
    anchor_ids: ['anc_1'],
    relation: 'supports',
    authored_by: 'writer_v1',
    created_at: ISO,
    ...overrides,
  };
}

function makeReview(overrides: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    review_id: 'rev_1',
    project_id: 'prj_1',
    subject_type: 'evidence_link_revision',
    subject_revision_id: 'elr_1',
    judgement: 'passed_model',
    method: 'model',
    reviewer_build: 'reviewer_v1',
    input_hash: sha256Hex('elr_1'),
    rationale: '按 §4.3 复核口径检查',
    reviewed_at: ISO,
    ...overrides,
  };
}

function makeDependency(overrides: Partial<ClaimDependency> = {}): ClaimDependency {
  return {
    claim_dependency_id: 'dep_1',
    project_id: 'prj_1',
    parent_claim_revision_id: 'cr_1',
    child_claim_revision_id: 'cr_inf',
    dependency_type: 'premise',
    rationale: '嵌入环节满足是整链判断的前提之一',
    created_at: ISO,
    ...overrides,
  };
}

function makeRegistry(overrides: Partial<SnapshotRegistry> = {}): SnapshotRegistry {
  const claim1 = makeClaim();
  const claimInf = makeInferenceClaim();
  const anchor = makeAnchor();
  const parseRecord = {
    parse_revision_id: 'parse_1',
    project_id: 'prj_1',
    source_version_id: 'sv_1',
  };
  return {
    source_versions_by_id: new Map([['sv_1', { source_version_id: 'sv_1', project_id: 'prj_1' }]]),
    parse_revisions_by_id: new Map([['parse_1', parseRecord]]),
    claims_by_id: new Map([
      [claim1.claim_revision_id, claim1],
      [claimInf.claim_revision_id, claimInf],
    ]),
    evidence_links_by_id: new Map([['elr_1', makeLink()]]),
    anchors_by_id: new Map([[anchor.anchor_id, anchor]]),
    review_records_by_id: new Map([['rev_1', makeReview()]]),
    claim_dependencies_by_id: new Map([['dep_1', makeDependency()]]),
    ...overrides,
  };
}

/** 键顺序规范的基础 draft；键顺序噪声测试用 reorderDraft 打乱。 */
function makeDraft(overrides: Partial<ResearchSnapshot> = {}): ResearchSnapshot {
  return {
    snapshot_id: 'snap_1',
    project_id: 'prj_1',
    task_id: 'task_1',
    state: 'draft',
    task_spec_revision: 'spec_7',
    question_ids: ['q_1'],
    source_version_ids: ['sv_1'],
    parse_revision_ids: ['parse_1'],
    claim_revision_ids: ['cr_1', 'cr_inf'],
    evidence_link_revision_ids: ['elr_1'],
    review_record_ids: ['rev_1'],
    claim_dependency_ids: ['dep_1'],
    validation_policy_id: 'policy_standard',
    policy_epoch: 'epoch_1',
    ...overrides,
  };
}

/** 打乱顶层键插入顺序并打乱集合内部顺序，内容等价（确定性测试用）。 */
function reorderDraft(draft: ResearchSnapshot): ResearchSnapshot {
  return {
    claim_dependency_ids: [...draft.claim_dependency_ids].reverse(),
    retrieval_config: draft.retrieval_config,
    review_record_ids: [...draft.review_record_ids].reverse(),
    policy_epoch: draft.policy_epoch,
    evidence_link_revision_ids: [...draft.evidence_link_revision_ids].reverse(),
    validation_policy_id: draft.validation_policy_id,
    claim_revision_ids: [...draft.claim_revision_ids].reverse(),
    parse_revision_ids: [...draft.parse_revision_ids].reverse(),
    task_id: draft.task_id,
    source_version_ids: [...draft.source_version_ids].reverse(),
    state: draft.state,
    task_spec_revision: draft.task_spec_revision,
    question_ids: [...draft.question_ids].reverse(),
    project_id: draft.project_id,
    snapshot_id: draft.snapshot_id,
  };
}

function catchError(fn: () => unknown, expectedReason: string): ResearchCoreError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ResearchCoreError, '应抛出 ResearchCoreError');
  assert.equal(caught.code, VALIDATION_BLOCKED);
  assert.equal(caught.details.reason, expectedReason);
  return caught;
}

// ---------------------------------------------------------------------------
// 确定性（§5.1）
// ---------------------------------------------------------------------------

test('§5.1：相同内容、不同键插入顺序与集合顺序 → 相同 sealed_manifest_hash', () => {
  const draft = makeDraft();
  const sealedA = sealSnapshot(draft, makeRegistry(), { sealed_at: '2026-11-27T12:00:00Z' });
  const sealedB = sealSnapshot(reorderDraft(draft), makeRegistry(), { sealed_at: '2026-11-27T15:30:00Z' });
  assert.equal(sealedA.sealed_manifest_hash, sealedB.sealed_manifest_hash);
  // hash 只绑定内容：sealed_at 不同不影响 manifest hash。
  assert.notEqual(sealedA.sealed_at, sealedB.sealed_at);
  // 与 manifest 载荷的直接 stableHash 一致（可独立复核）。
  assert.equal(sealedA.sealed_manifest_hash, stableHash(buildSnapshotManifest(draft)));
});

test('§5.1：retrieval_config 键顺序不影响 hash；NaN 拒绝；孤立代理项拒绝', () => {
  const draftA = makeDraft({ retrieval_config: { top_k: 8, index_build: 'idx_1' } });
  const draftB = makeDraft({ retrieval_config: { index_build: 'idx_1', top_k: 8 } });
  assert.equal(
    sealSnapshot(draftA, makeRegistry()).sealed_manifest_hash,
    sealSnapshot(draftB, makeRegistry()).sealed_manifest_hash,
  );
  catchError(() => sealSnapshot(makeDraft({ retrieval_config: { top_k: Number.NaN } }), makeRegistry()), 'non_finite_number');
  catchError(() => sealSnapshot(makeDraft({ policy_epoch: 'epoch_\uD800' }), makeRegistry()), 'invalid_unicode');
});

test('§5.1：sealed_at 必须是 ISO-8601；缺省时不写 sealed_at', () => {
  catchError(() => sealSnapshot(makeDraft(), makeRegistry(), { sealed_at: '2026-11-27 12:00:00' }), 'invalid_timestamp');
  const sealed = sealSnapshot(makeDraft(), makeRegistry(), { sealed_at: '2026-11-27T12:00:00.500Z' });
  assert.equal(sealed.sealed_at, '2026-11-27T12:00:00.500Z');
  const noTime = sealSnapshot(makeDraft(), makeRegistry());
  assert.equal(noTime.sealed_at, undefined);
  assert.equal(typeof noTime.sealed_manifest_hash, 'string');
});

test('§5.1：canonicalManifestText 与 manifest 载荷一致（引用集合已排序）', () => {
  const draft = reorderDraft(makeDraft());
  const text = canonicalManifestText(draft);
  // 对象键按序输出；claim_revision_ids 经 sortIds 后为 cr_1, cr_inf。
  assert.equal(text.startsWith('{"claim_dependency_ids":["dep_1"]'), true);
  assert.equal(text.includes('"claim_revision_ids":["cr_1","cr_inf"]'), true);
});

// ---------------------------------------------------------------------------
// 状态机（§5.1：draft / sealed / revoked）
// ---------------------------------------------------------------------------

test('仅 draft 可 seal：sealed/revoked 状态拒绝；draft 带封存字段拒绝', () => {
  const sealed = sealSnapshot(makeDraft(), makeRegistry());
  catchError(() => sealSnapshot(sealed, makeRegistry()), 'invalid_state');
  const revoked = revokeSnapshot(sealed, '来源删除（A18）');
  catchError(() => sealSnapshot(revoked, makeRegistry()), 'invalid_state');
  const forged = makeDraft({ sealed_manifest_hash: 'deadbeef' });
  catchError(() => sealSnapshot(forged, makeRegistry()), 'snapshot_already_sealed');
});

test('A18：draft 不可 revoke；sealed → revoked 生效并写入 revoked_reason；revoked 不可再 revoke', () => {
  const draft = makeDraft();
  catchError(() => revokeSnapshot(draft, '原因'), 'invalid_state');
  const sealed = sealSnapshot(draft, makeRegistry(), { sealed_at: ISO });
  const revoked = revokeSnapshot(sealed, '资料删除或权限撤回（§7.2 / D09）');
  assert.equal(revoked.state, 'revoked');
  assert.equal(revoked.revoked_reason, '资料删除或权限撤回（§7.2 / D09）');
  assert.equal(revoked.sealed_manifest_hash, sealed.sealed_manifest_hash);
  catchError(() => revokeSnapshot(revoked, '再次撤销'), 'invalid_state');
  catchError(() => revokeSnapshot(sealed, '   '), 'empty_revoked_reason');
});

// ---------------------------------------------------------------------------
// 完整性检查（§10：snapshot.seal 全链核对）
// ---------------------------------------------------------------------------

test('悬空引用：锚点 / 链接 / 结论 / 复核 / 依赖 / 资料版本不存在 → 拒绝', () => {
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ anchors_by_id: new Map() })), 'anchor_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ evidence_links_by_id: new Map() })), 'evidence_link_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ claims_by_id: new Map() })), 'claim_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ review_records_by_id: new Map() })), 'review_record_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ claim_dependencies_by_id: new Map() })), 'claim_dependency_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ source_versions_by_id: new Map() })), 'source_version_not_found');
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ parse_revisions_by_id: new Map() })), 'parse_revision_not_found');
});

test('项目归属：registry 记录与快照 project_id 不一致 → 拒绝（A20）', () => {
  const claimsById = new Map(makeRegistry().claims_by_id);
  claimsById.set('cr_1', makeClaim({ project_id: 'prj_other' }));
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ claims_by_id: claimsById })), 'project_mismatch');
  const anchorsById = new Map(makeRegistry().anchors_by_id);
  anchorsById.set('anc_1', makeAnchor({ project_id: 'prj_other' }));
  catchError(() => sealSnapshot(makeDraft(), makeRegistry({ anchors_by_id: anchorsById })), 'project_mismatch');
});

test('链接的结论必须 ∈ 快照；复核对象必须在快照对应集合内', () => {
  // 快照结论集合去掉 cr_1（保留 cr_inf 满足依赖端点），链接绑定的 cr_1 不在快照内。
  catchError(
    () => sealSnapshot(makeDraft({ claim_revision_ids: ['cr_inf'] }), makeRegistry()),
    'link_claim_not_in_snapshot',
  );
  catchError(
    () => sealSnapshot(makeDraft({ review_record_ids: ['rev_1', 'rev_out'] }), makeRegistry({
      review_records_by_id: new Map([
        ['rev_1', makeReview()],
        ['rev_out', makeReview({ review_id: 'rev_out', subject_revision_id: 'elr_missing' })],
      ]),
    })),
    'review_subject_not_in_snapshot',
  );
});

test('锚点版本链一致：source_version / parse_revision ∈ 快照且 parse_revision 确实属于该 source_version', () => {
  // 锚点的内容版本不在快照资料集内（sv_other 存在于 registry，但快照只选中 sv_1）。
  const anchorOnOtherVersion = makeRegistry({
    source_versions_by_id: new Map([
      ['sv_1', { source_version_id: 'sv_1', project_id: 'prj_1' }],
      ['sv_other', { source_version_id: 'sv_other', project_id: 'prj_1' }],
    ]),
    anchors_by_id: new Map([['anc_1', makeAnchor({ source_version_id: 'sv_other' })]]),
  });
  catchError(() => sealSnapshot(makeDraft(), anchorOnOtherVersion), 'anchor_source_version_not_in_snapshot');
  // 锚点的解析修订不在快照内。
  const anchorOnOtherParse = makeRegistry({
    parse_revisions_by_id: new Map([
      ['parse_1', { parse_revision_id: 'parse_1', project_id: 'prj_1', source_version_id: 'sv_1' }],
      ['parse_other', { parse_revision_id: 'parse_other', project_id: 'prj_1', source_version_id: 'sv_1' }],
    ]),
    anchors_by_id: new Map([['anc_1', makeAnchor({ parse_revision_id: 'parse_other' })]]),
  });
  catchError(() => sealSnapshot(makeDraft(), anchorOnOtherParse), 'anchor_parse_revision_not_in_snapshot');
  // parse_revision 属于另一个 source_version（链断裂）：快照同时选中 sv_1/sv_other，
  // parse_1 的上游是 sv_other（∈ 快照），锚点声称 sv_1 → 链不一致。
  const brokenChain = makeRegistry({
    source_versions_by_id: new Map([
      ['sv_1', { source_version_id: 'sv_1', project_id: 'prj_1' }],
      ['sv_other', { source_version_id: 'sv_other', project_id: 'prj_1' }],
    ]),
    parse_revisions_by_id: new Map([
      ['parse_1', { parse_revision_id: 'parse_1', project_id: 'prj_1', source_version_id: 'sv_other' }],
    ]),
  });
  catchError(
    () => sealSnapshot(makeDraft({ source_version_ids: ['sv_1', 'sv_other'] }), brokenChain),
    'anchor_parse_chain_mismatch',
  );
  // 解析修订所属内容版本不在快照资料集内（sv_x 存在于 registry 但快照不选中）。
  catchError(
    () => sealSnapshot(makeDraft({ parse_revision_ids: ['parse_1'], source_version_ids: ['sv_1'] }), makeRegistry({
      source_versions_by_id: new Map([
        ['sv_1', { source_version_id: 'sv_1', project_id: 'prj_1' }],
        ['sv_x', { source_version_id: 'sv_x', project_id: 'prj_1' }],
      ]),
      parse_revisions_by_id: new Map([
        ['parse_1', { parse_revision_id: 'parse_1', project_id: 'prj_1', source_version_id: 'sv_x' }],
      ]),
    })),
    'parse_revision_source_not_in_snapshot',
  );
});

test('依赖：端点 ∈ 快照且无环（A13）；inference 必须有依赖且推导说明非空', () => {
  // 依赖端点不在快照结论集合内。
  catchError(
    () => sealSnapshot(makeDraft({ claim_revision_ids: ['cr_1'] }), makeRegistry()),
    'dependency_endpoint_not_in_snapshot',
  );
  // 快照内的依赖图成环。
  const cyclic = makeRegistry({
    claims_by_id: new Map([
      ['cr_1', makeClaim()],
      ['cr_inf', makeInferenceClaim()],
    ]),
    claim_dependencies_by_id: new Map([
      ['dep_1', makeDependency()],
      ['dep_2', makeDependency({ claim_dependency_id: 'dep_2', parent_claim_revision_id: 'cr_inf', child_claim_revision_id: 'cr_1', rationale: '回环推导' })],
    ]),
  });
  catchError(
    () => sealSnapshot(makeDraft({ claim_dependency_ids: ['dep_1', 'dep_2'] }), cyclic),
    'dependency_cycle_in_snapshot',
  );
  // inference 缺依赖。
  catchError(
    () => sealSnapshot(makeDraft({ claim_dependency_ids: [] }), makeRegistry()),
    'inference_missing_dependency',
  );
  // 依赖推导说明为空。
  catchError(
    () => sealSnapshot(makeDraft(), makeRegistry({ claim_dependencies_by_id: new Map([['dep_1', makeDependency({ rationale: '' })]]) })),
    'inference_rationale_empty',
  );
});

test('结论归属：task / question 与快照不一致 → 拒绝', () => {
  catchError(
    () => sealSnapshot(makeDraft({ task_id: 'task_other' }), makeRegistry()),
    'claim_task_mismatch',
  );
  catchError(
    () => sealSnapshot(makeDraft({ question_ids: ['q_other'] }), makeRegistry()),
    'claim_question_not_in_snapshot',
  );
});

test('引用集合重复 id → 拒绝；非字符串 id → 拒绝', () => {
  catchError(
    () => sealSnapshot(makeDraft({ claim_revision_ids: ['cr_1', 'cr_1', 'cr_inf'] }), makeRegistry()),
    'duplicate_id',
  );
  catchError(
    () => sealSnapshot(makeDraft({ question_ids: ['q_1', 42 as unknown as string] }), makeRegistry()),
    'snapshot_ids_invalid',
  );
  catchError(
    () => sealSnapshot(makeDraft({ policy_epoch: '' }), makeRegistry()),
    'snapshot_fields_missing',
  );
});

test('seal 不修改入参 draft；返回的 sealed 快照保留原字段', () => {
  const draft = makeDraft();
  const sealed = sealSnapshot(draft, makeRegistry(), { sealed_at: ISO });
  assert.equal(draft.state, 'draft');
  assert.equal(draft.sealed_manifest_hash, undefined);
  assert.equal(sealed.snapshot_id, draft.snapshot_id);
  assert.equal(sealed.project_id, draft.project_id);
  assert.equal(sealed.task_id, draft.task_id);
  assert.equal(sealed.task_spec_revision, draft.task_spec_revision);
  assert.equal(sealed.validation_policy_id, draft.validation_policy_id);
  assert.equal(sealed.state, 'sealed');
  assert.match(sealed.sealed_manifest_hash as string, /^[0-9a-f]{64}$/);
});
