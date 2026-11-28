// 推断依赖 DAG（v0.2 §4.4 / A13，docs/contracts/object-dictionary.md §2.5）：
// ClaimDependency 记录 parent_claim_revision_id（上游前提）→ child_claim_revision_id（下游推断），
// 依赖关系必须为有向无环图；写入前检查项目范围、修订存在性、自引用和环。
// "后续推断"必须保存显式依赖，不凭报告正文里的引用文字推测（§3.4）。
//
// 影响传播（§4.4）：上游证据被撤回、删除、改为不支持时，所有后代推断和引用它们的
// 报告标记 review_required；collectImpactedRevisions 沿 parent→child 方向传递收集后代。
//
// 全部为纯函数：addClaimDependency 不修改入参数组，返回追加后的新数组；
// 失败抛 ResearchCoreError（code=VALIDATION_BLOCKED；跨项目属范围不匹配 → SCOPE_MISMATCH），
// details.reason 区分原因（对应验收用例 A13）。

import { ResearchCoreError, SCOPE_MISMATCH, VALIDATION_BLOCKED } from './errors.ts';
import type { ClaimDependency, ClaimRevision } from './types.ts';
import { assertIso8601Timestamp, sortIds } from './canonical.ts';

const DEPENDENCY_TYPES: readonly ClaimDependency['dependency_type'][] = [
  'premise',
  'derivation',
  'qualification',
];

/** 环检测所需的最小边形状；ClaimDependency 满足该形状。 */
export interface DependencyEdge {
  parent_claim_revision_id: string;
  child_claim_revision_id: string;
}

/**
 * 环判定（A13）：对给定边集（视为 parent→child 的有向边）做 DFS，
 * 存在任一节点沿边可达自身即成环。返回 true 表示有环。
 * 该函数供 addClaimDependency（增量判定）与 snapshot.seal（§5.1 全量核对）共用。
 */
export function hasClaimDependencyCycle(dependencies: readonly DependencyEdge[]): boolean {
  const childrenByParent = new Map<string, string[]>();
  for (const dependency of dependencies) {
    const list = childrenByParent.get(dependency.parent_claim_revision_id) ?? [];
    list.push(dependency.child_claim_revision_id);
    childrenByParent.set(dependency.parent_claim_revision_id, list);
  }
  // 三色标记：0 未访问、1 在栈中、2 已完成。
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (node: string): boolean => {
    const current = state.get(node) ?? 0;
    if (current === 1) {
      return true; // 回到栈中节点：成环
    }
    if (current === 2) {
      return false;
    }
    state.set(node, 1);
    for (const child of childrenByParent.get(node) ?? []) {
      if (visit(child)) {
        return true;
      }
    }
    state.set(node, 2);
    return false;
  };
  for (const parent of childrenByParent.keys()) {
    if (visit(parent)) {
      return true;
    }
  }
  return false;
}

/**
 * 新增一条推断依赖（§4.4 / A13）。校验顺序与拒绝原因：
 *   1. claim_dependency_id 非空（'dependency_id_required'）且不与既有重复（'duplicate_dependency_id'）；
 *   2. dependency_type 属于枚举（'invalid_dependency_type'）；
 *   3. 推导说明 rationale 非空（'rationale_required'；§4.4 依赖必须显式保存推导说明）；
 *   4. created_at 为 ISO-8601（'invalid_timestamp'）；
 *   5. parent/child 非空（'dependency_endpoint_required'）；
 *   6. 自引用 parent === child（'self_reference'）；
 *   7. 父/子修订存在于 revisionsById（'parent_revision_not_found' / 'child_revision_not_found'）；
 *   8. 项目一致：next.project_id 与父/子修订的 project_id 一致，否则跨项目 →
 *      SCOPE_MISMATCH（reason='cross_project_dependency'，A20：不能借 ID 绕过项目边界）；
 *   9. 重复边：相同 (parent, child) 对已存在（'duplicate_dependency'）；
 *  10. 环：加入 parent→child 边后，从 child 沿既有边可达 parent 即成环
 *      （'dependency_cycle'，A13：写入失败，不进入 sealed 快照）。
 * 通过返回追加后的新数组；入参数组与对象不被修改。
 */
export function addClaimDependency(
  existing: readonly ClaimDependency[],
  next: ClaimDependency,
  revisionsById: ReadonlyMap<string, ClaimRevision>,
): ClaimDependency[] {
  if (typeof next.claim_dependency_id !== 'string' || next.claim_dependency_id.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖记录缺少 claim_dependency_id', {
      details: { reason: 'dependency_id_required' },
    });
  }
  if (existing.some((dependency) => dependency.claim_dependency_id === next.claim_dependency_id)) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, 'claim_dependency_id 已存在', {
      details: {
        reason: 'duplicate_dependency_id',
        claim_dependency_id: next.claim_dependency_id,
      },
    });
  }
  if (!DEPENDENCY_TYPES.includes(next.dependency_type)) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `dependency_type 取值非法：${String(next.dependency_type)}`, {
      details: { reason: 'invalid_dependency_type', claim_dependency_id: next.claim_dependency_id },
    });
  }
  if (typeof next.rationale !== 'string' || next.rationale.trim().length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖缺少推导说明（§4.4：依赖必须显式保存推导说明）', {
      details: { reason: 'rationale_required', claim_dependency_id: next.claim_dependency_id },
    });
  }
  assertIso8601Timestamp(next.created_at, 'created_at');
  if (
    typeof next.parent_claim_revision_id !== 'string' ||
    next.parent_claim_revision_id.length === 0 ||
    typeof next.child_claim_revision_id !== 'string' ||
    next.child_claim_revision_id.length === 0
  ) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖缺少 parent 或 child 结论修订', {
      details: { reason: 'dependency_endpoint_required', claim_dependency_id: next.claim_dependency_id },
    });
  }
  if (next.parent_claim_revision_id === next.child_claim_revision_id) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖不允许自引用（A13）', {
      details: {
        reason: 'self_reference',
        claim_revision_id: next.parent_claim_revision_id,
      },
    });
  }
  const parent = revisionsById.get(next.parent_claim_revision_id);
  if (parent === undefined) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖的父结论修订不存在', {
      details: {
        reason: 'parent_revision_not_found',
        claim_revision_id: next.parent_claim_revision_id,
      },
    });
  }
  const child = revisionsById.get(next.child_claim_revision_id);
  if (child === undefined) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '依赖的子结论修订不存在', {
      details: {
        reason: 'child_revision_not_found',
        claim_revision_id: next.child_claim_revision_id,
      },
    });
  }
  if (next.project_id !== parent.project_id || next.project_id !== child.project_id) {
    throw new ResearchCoreError(SCOPE_MISMATCH, '依赖的父/子修订与依赖记录不属于同一项目（A20）', {
      details: {
        reason: 'cross_project_dependency',
        claim_dependency_id: next.claim_dependency_id,
        parent_claim_revision_id: next.parent_claim_revision_id,
        child_claim_revision_id: next.child_claim_revision_id,
      },
    });
  }
  const duplicateEdge = existing.some(
    (dependency) =>
      dependency.parent_claim_revision_id === next.parent_claim_revision_id &&
      dependency.child_claim_revision_id === next.child_claim_revision_id,
  );
  if (duplicateEdge) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '相同 (parent, child) 的依赖边已存在', {
      details: {
        reason: 'duplicate_dependency',
        parent_claim_revision_id: next.parent_claim_revision_id,
        child_claim_revision_id: next.child_claim_revision_id,
      },
    });
  }
  // 环判定：新边 parent→child 加入后，若从 child 沿既有边可达 parent，则新边使 parent 可达自身。
  const closesCycle = reachabilityExists(
    existing,
    next.child_claim_revision_id,
    next.parent_claim_revision_id,
  );
  if (closesCycle) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '加入该依赖会形成环（A13：依赖关系必须为有向无环图）', {
      details: {
        reason: 'dependency_cycle',
        parent_claim_revision_id: next.parent_claim_revision_id,
        child_claim_revision_id: next.child_claim_revision_id,
      },
    });
  }
  return [...existing, next];
}

/** 在给定边集上判断 from 是否沿 parent→child 方向可达 to（DFS）。 */
function reachabilityExists(
  dependencies: readonly DependencyEdge[],
  from: string,
  to: string,
): boolean {
  const childrenByParent = new Map<string, string[]>();
  for (const dependency of dependencies) {
    const list = childrenByParent.get(dependency.parent_claim_revision_id) ?? [];
    list.push(dependency.child_claim_revision_id);
    childrenByParent.set(dependency.parent_claim_revision_id, list);
  }
  const visited = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const node = stack.pop() as string;
    if (node === to) {
      return true;
    }
    if (visited.has(node)) {
      continue;
    }
    visited.add(node);
    for (const child of childrenByParent.get(node) ?? []) {
      if (!visited.has(child)) {
        stack.push(child);
      }
    }
  }
  return false;
}

/**
 * 影响传播（§4.4）：给定发生变化的结论修订集合（上游撤回/删除/改为不支持），
 * 沿 parent→child 方向传递收集全部后代修订（不含 changed_ids 本身，除非它同时
 * 是某变化修订的后代）。结果按 sortIds 排序去重，保证确定性输出。
 */
export function collectImpactedRevisions(
  existing: readonly ClaimDependency[],
  changedIds: readonly string[],
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const dependency of existing) {
    const list = childrenByParent.get(dependency.parent_claim_revision_id) ?? [];
    list.push(dependency.child_claim_revision_id);
    childrenByParent.set(dependency.parent_claim_revision_id, list);
  }
  const impacted = new Set<string>();
  const queue = [...changedIds];
  while (queue.length > 0) {
    const current = queue.pop() as string;
    for (const child of childrenByParent.get(current) ?? []) {
      if (!impacted.has(child)) {
        impacted.add(child);
        queue.push(child);
      }
    }
  }
  return sortIds([...impacted]);
}
