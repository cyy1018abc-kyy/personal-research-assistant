// 推断依赖 DAG 的契约测试（v0.2 §4.4 / A13 / docs/contracts/object-dictionary.md §2.5）：
// 环、自引用、跨项目、不存在修订、重复边全部拒绝；collectImpactedRevisions 传播正确（§4.4）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ResearchCoreError, SCOPE_MISMATCH, VALIDATION_BLOCKED } from '../src/errors.ts';
import type { ClaimDependency, ClaimRevision } from '../src/types.ts';
import { addClaimDependency, collectImpactedRevisions, hasClaimDependencyCycle } from '../src/dependencies.ts';

const ISO = '2026-11-27T10:00:00Z';

function makeClaim(claimRevisionId: string, overrides: Partial<ClaimRevision> = {}): ClaimRevision {
  return {
    claim_id: claimRevisionId.replace('cr_', 'clm_'),
    claim_revision_id: claimRevisionId,
    project_id: 'prj_1',
    task_id: 'task_1',
    question_id: 'q_1',
    statement: `结论 ${claimRevisionId}`,
    kind: 'reported_fact',
    scope: { object: '组件甲' },
    epistemic_status: 'insufficient',
    freshness_status: 'review_required',
    authored_by: 'writer_v1',
    created_at: ISO,
    ...overrides,
  };
}

function makeDependency(parent: string, child: string, overrides: Partial<ClaimDependency> = {}): ClaimDependency {
  return {
    claim_dependency_id: `dep_${parent}_${child}`,
    project_id: 'prj_1',
    parent_claim_revision_id: parent,
    child_claim_revision_id: child,
    dependency_type: 'premise',
    rationale: '由前提推导',
    created_at: ISO,
    ...overrides,
  };
}

function catchError(fn: () => unknown, expectedCode: string, expectedReason: string): ResearchCoreError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ResearchCoreError, '应抛出 ResearchCoreError');
  assert.equal(caught.code, expectedCode);
  assert.equal(caught.details.reason, expectedReason);
  return caught;
}

function revisionIndex(...claims: ClaimRevision[]): Map<string, ClaimRevision> {
  return new Map(claims.map((claim) => [claim.claim_revision_id, claim]));
}

// ---------------------------------------------------------------------------
// addClaimDependency（A13）
// ---------------------------------------------------------------------------

test('A13：正常添加依赖——返回追加后的新数组，不改入参', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'));
  const existing: ClaimDependency[] = [];
  const next = makeDependency('cr_a', 'cr_b');
  const result = addClaimDependency(existing, next, revisions);
  assert.equal(result.length, 1);
  assert.equal(result[0], next);
  assert.equal(existing.length, 0); // 入参数组不变
  // 链式追加：a→b、b→c 合法。
  const revisions3 = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'), makeClaim('cr_c'));
  const chain = addClaimDependency(result, makeDependency('cr_b', 'cr_c', { claim_dependency_id: 'dep_b_c' }), revisions3);
  assert.equal(chain.length, 2);
});

test('A13：自引用 → 拒绝（self_reference）', () => {
  const revisions = revisionIndex(makeClaim('cr_a'));
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_a'), revisions),
    VALIDATION_BLOCKED,
    'self_reference',
  );
});

test('A13：跨项目依赖 → SCOPE_MISMATCH（A20）', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b', { project_id: 'prj_other' }));
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_b'), revisions),
    SCOPE_MISMATCH,
    'cross_project_dependency',
  );
  // 依赖记录自身的 project_id 与端点不一致同样拒绝。
  catchError(
    () =>
      addClaimDependency(
        [],
        makeDependency('cr_a', 'cr_b', { project_id: 'prj_other2' }),
        revisionIndex(makeClaim('cr_a'), makeClaim('cr_b')),
      ),
    SCOPE_MISMATCH,
    'cross_project_dependency',
  );
});

test('A13：父/子修订不存在 → 拒绝', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'));
  catchError(
    () => addClaimDependency([], makeDependency('cr_missing', 'cr_b'), revisions),
    VALIDATION_BLOCKED,
    'parent_revision_not_found',
  );
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_missing'), revisions),
    VALIDATION_BLOCKED,
    'child_revision_not_found',
  );
});

test('A13：重复边 / 重复 id → 拒绝', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'));
  const first = makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'dep_1' });
  const existing = addClaimDependency([], first, revisions);
  // 相同 (parent, child) 对（即使 id 不同）也算重复边。
  catchError(
    () => addClaimDependency(existing, makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'dep_2' }), revisions),
    VALIDATION_BLOCKED,
    'duplicate_dependency',
  );
  // 相同 claim_dependency_id 拒绝。
  catchError(
    () => addClaimDependency(existing, makeDependency('cr_b', 'cr_a', { claim_dependency_id: 'dep_1' }), revisions),
    VALIDATION_BLOCKED,
    'duplicate_dependency_id',
  );
});

test('A13：环 → 拒绝（dependency_cycle）', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'), makeClaim('cr_c'));
  // a→b 之后添加 b→a：从 child(a) 沿既有边 a→b 可达 parent(b) → 成环。
  const edges = addClaimDependency([], makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'dep_ab' }), revisions);
  catchError(
    () => addClaimDependency(edges, makeDependency('cr_b', 'cr_a', { claim_dependency_id: 'dep_ba' }), revisions),
    VALIDATION_BLOCKED,
    'dependency_cycle',
  );
  // 长环：a→b→c 之后添加 c→a。
  const chain = addClaimDependency(edges, makeDependency('cr_b', 'cr_c', { claim_dependency_id: 'dep_bc' }), revisions);
  catchError(
    () => addClaimDependency(chain, makeDependency('cr_c', 'cr_a', { claim_dependency_id: 'dep_ca' }), revisions),
    VALIDATION_BLOCKED,
    'dependency_cycle',
  );
  // 不成环的分支（c→b 不构成环吗？b 可达 c，c→b 使 b 可达自身 → 成环，必须拒绝）。
  catchError(
    () => addClaimDependency(chain, makeDependency('cr_c', 'cr_b', { claim_dependency_id: 'dep_cb' }), revisions),
    VALIDATION_BLOCKED,
    'dependency_cycle',
  );
});

test('A13：rationale 为空 / dependency_type 非法 / 时间戳非法 → 拒绝', () => {
  const revisions = revisionIndex(makeClaim('cr_a'), makeClaim('cr_b'));
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_b', { rationale: '  ' }), revisions),
    VALIDATION_BLOCKED,
    'rationale_required',
  );
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_b', { dependency_type: 'bogus' as never }), revisions),
    VALIDATION_BLOCKED,
    'invalid_dependency_type',
  );
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_b', { created_at: '2026/11/27' }), revisions),
    VALIDATION_BLOCKED,
    'invalid_timestamp',
  );
  catchError(
    () => addClaimDependency([], makeDependency('cr_a', 'cr_b', { claim_dependency_id: '' }), revisions),
    VALIDATION_BLOCKED,
    'dependency_id_required',
  );
});

test('hasClaimDependencyCycle：全量边集的环检测（供 snapshot.seal 复用）', () => {
  assert.equal(hasClaimDependencyCycle([]), false);
  assert.equal(hasClaimDependencyCycle([makeDependency('cr_a', 'cr_b')]), false);
  assert.equal(hasClaimDependencyCycle([makeDependency('cr_a', 'cr_b'), makeDependency('cr_b', 'cr_a')]), true);
  assert.equal(
    hasClaimDependencyCycle([
      makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'd1' }),
      makeDependency('cr_b', 'cr_c', { claim_dependency_id: 'd2' }),
      makeDependency('cr_c', 'cr_b', { claim_dependency_id: 'd3' }),
    ]),
    true,
  );
});

// ---------------------------------------------------------------------------
// collectImpactedRevisions（§4.4 影响传播）
// ---------------------------------------------------------------------------

test('§4.4：沿 parent→child 传递收集全部后代', () => {
  // 链：a→b→c→d
  const edges = [
    makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'd1' }),
    makeDependency('cr_b', 'cr_c', { claim_dependency_id: 'd2' }),
    makeDependency('cr_c', 'cr_d', { claim_dependency_id: 'd3' }),
  ];
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_a']), ['cr_b', 'cr_c', 'cr_d']);
  // 中游变化：c→d 受影响，a/b 不受影响。
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_c']), ['cr_d']);
  // 下游变化无后代 → 空数组。
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_d']), []);
  // 多个变化来源合并去重。
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_a', 'cr_c']), ['cr_b', 'cr_c', 'cr_d']);
});

test('§4.4：菱形依赖的后代收集（a→b, a→c, b→d, c→d）', () => {
  const edges = [
    makeDependency('cr_a', 'cr_b', { claim_dependency_id: 'd1' }),
    makeDependency('cr_a', 'cr_c', { claim_dependency_id: 'd2' }),
    makeDependency('cr_b', 'cr_d', { claim_dependency_id: 'd3' }),
    makeDependency('cr_c', 'cr_d', { claim_dependency_id: 'd4' }),
  ];
  // 结果按 sortIds 排序去重，输出确定。
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_a']), ['cr_b', 'cr_c', 'cr_d']);
});

test('§4.4：结果按约定排序（确定性输出），空图返回空数组', () => {
  const edges = [
    makeDependency('cr_z', 'cr_y', { claim_dependency_id: 'd1' }),
    makeDependency('cr_z', 'cr_x', { claim_dependency_id: 'd2' }),
  ];
  assert.deepEqual(collectImpactedRevisions(edges, ['cr_z']), ['cr_x', 'cr_y']);
  assert.deepEqual(collectImpactedRevisions([], ['cr_a']), []);
  assert.deepEqual(collectImpactedRevisions(edges, []), []);
});
