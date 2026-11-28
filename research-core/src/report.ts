// 报告树与引用清单（v0.2 §6.1 / §6.2，docs/contracts/report-nodes.md）。
// D05：报告先生成受约束的结构树，再渲染；Writer 输入是 sealed 快照，
// 输出 ReportTree，不直接交付任意 Markdown。
//
// validateReportTree（§6.1 节点表 / §6.3 V0-V1）执行结构检查并产出 ValidationFinding[]
// （§6.5：code/layer/severity/target_type/target_revision_id/message/repair_action/evidence_refs）：
//   - 快照必须已 sealed（D06）；tree.snapshot_id 必须一致——这些是运行前提，
//     不满足直接抛 VALIDATION_BLOCKED（reason 区分）；
//   - 其余按节点产出 findings：结构类 severity='blocks_delivery'（§6.3：V0/V1 硬阻断，
//     不能降级为警告），repair_action 按 §6.5 受限枚举映射（映射表见各 finding 的注释）；
//   - 注：正文语义扫描（标题/摘要/表注/过渡句是否夹带事实）属 V2 语义层（A16），
//     本模块只做结构检查，不保证发现一切遗漏（§6.1）。
//
// buildCitationManifest（§6.2）：CitationManifest 由系统生成，将报告局部引用编号映射到
// claim_revision、EvidenceLinkRevision、EvidenceAnchor、资料版本（来自锚点）；
// 编号属于报告修订，不作为全局身份。按节点顺序确定性编号；同 claim 多节点合并 entry。
//
// composeReportRevision（§6.2）：tree_hash / citation_manifest_hash 以 canonical+stableHash 计算；
// 返回 delivery_status='draft' 的 ReportRevision（验证与交付记录由后续流程登记）。
//
// 全部为纯函数：不修改入参、不访问数据库/文件/网络。

import { ResearchCoreError, VALIDATION_BLOCKED } from './errors.ts';
import type {
  ClaimDependency,
  ClaimRevision,
  CitationEntry,
  CitationManifest,
  EvidenceAnchor,
  EvidenceLinkRevision,
  ReportNode,
  ReportRevision,
  ReportTree,
  ResearchSnapshot,
  ReviewLevel,
  ValidationFinding,
} from './types.ts';
import { stableHash } from './canonical.ts';

// ---------------------------------------------------------------------------
// 验证索引（由调用方从存储层/sealed 快照构建；结构与 SnapshotRegistry 的对应子集兼容）
// ---------------------------------------------------------------------------

/** validateReportTree / buildCitationManifest 所需的只读索引（内容来自 sealed 快照）。 */
export interface ReportIndex {
  claims_by_id: ReadonlyMap<string, ClaimRevision>;
  evidence_links_by_id: ReadonlyMap<string, EvidenceLinkRevision>;
  anchors_by_id: ReadonlyMap<string, EvidenceAnchor>;
  claim_dependencies_by_id: ReadonlyMap<string, ClaimDependency>;
}

/**
 * 结构检查的 finding 组装。severity 一律 'blocks_delivery'（§6.3：结构类检查失败
 * 硬阻断交付，不能通过降低 severity 变成可忽略警告）。
 * repair_action 映射（§6.5 受限枚举）：
 *   - INVALID_NODE_REF / DUPLICATE_NODE_ID / INVALID_NODE_SHAPE / TABLE_COLUMN_INVALID /
 *     DANGLING_DEPENDENCY（依赖 id 不存在）→ 'rerender'（结构树必须对照 sealed 快照重新生成）
 *     或 'revise_claim'（引用的结论修订需先正确登记/修订）；
 *   - MISSING_CLAIM_LINK / TABLE_CELL_UNBOUND → 'add_evidence'（补齐证据关系）；
 *   - GAP_INVALID → 'mark_gap'（按缺口规范呈现）；
 *   - CONFLICT_INVALID → 'show_conflict'（按分歧呈现规范修正节点）。
 */
function structuralFinding(
  code: string,
  layer: ValidationFinding['layer'],
  targetType: string,
  targetRevisionId: string,
  message: string,
  repairAction: ValidationFinding['repair_action'],
  evidenceRefs: readonly string[],
): ValidationFinding {
  return {
    code,
    layer,
    severity: 'blocks_delivery',
    target_type: targetType,
    target_revision_id: targetRevisionId,
    message,
    repair_action: repairAction,
    evidence_refs: [...evidenceRefs],
  };
}

/** heading/connective 按类型不允许出现的事实承载字段（§6.1：结构元数据不承载未经登记的事实）。 */
const FACT_CARRYING_FIELDS: readonly string[] = [
  'claim_revision_id',
  'claim_revision_ids',
  'evidence_link_revision_ids',
  'dependency_ids',
  'question_id',
  'columns',
  'rows',
];

/** 校验 fact/recommendation/inference/conflict 引用的结论修订存在；返回该结论修订或 null。 */
function requireClaimReference(
  claimRevisionId: string,
  nodeId: string,
  index: ReportIndex,
  findings: ValidationFinding[],
  evidenceRefs: readonly string[] = [],
): ClaimRevision | null {
  const claim = index.claims_by_id.get(claimRevisionId);
  if (claim === undefined) {
    findings.push(
      structuralFinding(
        'INVALID_NODE_REF',
        'V0',
        'claim_revision',
        claimRevisionId,
        `节点 ${nodeId} 引用的结论修订未登记在快照中`,
        'revise_claim',
        [...evidenceRefs, nodeId],
      ),
    );
    return null;
  }
  return claim;
}

/**
 * 校验报告树（§6.1 / §6.3 V0-V1 / report-nodes.md §1）。
 * 运行前提（不满足抛 VALIDATION_BLOCKED）：
 *   - snapshot.state === 'sealed'（reason='snapshot_not_sealed'，D06：报告绑定 sealed 快照）；
 *   - tree.snapshot_id === snapshot.snapshot_id（reason='snapshot_id_mismatch'）；
 *   - tree.schema_version === '1.0'（reason='unsupported_schema_version'）。
 * 逐节点检查（产出 findings，全部 severity='blocks_delivery'）：
 *   - node_id 唯一（DUPLICATE_NODE_ID，V0/rerender）；
 *   - fact：claim_revision_id ∈ 快照结论（INVALID_NODE_REF，V0/revise_claim）；
 *     evidence_link_revision_ids 非空、存在且属于该 claim（MISSING_CLAIM_LINK，V1/add_evidence）；
 *   - inference：claim_revision_id ∈ 快照；dependency_ids 存在且依赖的 child 端为该 claim
 *     （依赖方向按 §4.4：parent=前提、child=下游推断；任务书中"parent 为该 claim"按此语义
 *     落为"依赖的 child 为该 claim"——推断节点引用的前提依赖应指向推断本身；
 *     id 不存在 → DANGLING_DEPENDENCY/V0/rerender，child 不匹配或无依赖 → DANGLING_DEPENDENCY/V0/revise_claim）；
 *   - recommendation：claim_revision_id ∈ 快照（INVALID_NODE_REF）。目标/权衡说明
 *     （§4.2）在 ReportNode 类型中无结构化字段，属正文语义层（V2），此处不检查；
 *   - conflict：至少两个不同 claim（CONFLICT_INVALID，V2/show_conflict）；
 *     引用的结论存在（INVALID_NODE_REF）；evidence links 存在且属于所列结论
 *     （MISSING_CLAIM_LINK，V1/add_evidence）；
 *   - gap：question_id ∈ 快照 question_ids（GAP_INVALID，V0/mark_gap）且 reason 非空
 *     （GAP_INVALID，V3/mark_gap）；
 *   - table：列 key 唯一（TABLE_COLUMN_INVALID，V0/rerender）；承载事实的单元必须绑定
 *     结论修订：单元声明了 evidence_link_revision_ids 却没有 claim_revision_id →
 *     TABLE_CELL_UNBOUND（V1/add_evidence）；单元的 claim_revision_id 必须存在
 *     （INVALID_NODE_REF），其 evidence links 必须属于该 claim（MISSING_CLAIM_LINK）。
 *     待契约确认：table 单元的类型系统未冻结（report-nodes.md §5），本实现以
 *     "单元声明了证据引用"作为"承载事实"的判定标志；
 *   - heading/connective：不得携带事实字段（INVALID_NODE_SHAPE，V0/rerender）。
 */
export function validateReportTree(
  tree: ReportTree,
  snapshot: ResearchSnapshot,
  index: ReportIndex,
): ValidationFinding[] {
  if (snapshot.state !== 'sealed') {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告树校验要求快照已 sealed（D06）', {
      details: { reason: 'snapshot_not_sealed', snapshot_id: snapshot.snapshot_id },
    });
  }
  if (tree.snapshot_id !== snapshot.snapshot_id) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告树绑定的快照与给定快照不一致', {
      details: {
        reason: 'snapshot_id_mismatch',
        tree_snapshot_id: tree.snapshot_id,
        snapshot_id: snapshot.snapshot_id,
      },
    });
  }
  if (tree.schema_version !== '1.0') {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `不支持的报告树 schema_version：${String(tree.schema_version)}`, {
      details: { reason: 'unsupported_schema_version', schema_version: tree.schema_version },
    });
  }

  const findings: ValidationFinding[] = [];
  const seenNodeIds = new Set<string>();

  for (const node of tree.nodes) {
    // node_id 唯一（§6.1 结构树的最基本约束）。
    if (seenNodeIds.has(node.node_id)) {
      findings.push(
        structuralFinding(
          'DUPLICATE_NODE_ID',
          'V0',
          'report_node',
          node.node_id,
          `节点 id 重复：${node.node_id}`,
          'rerender',
          [node.node_id],
        ),
      );
    } else {
      seenNodeIds.add(node.node_id);
    }

    switch (node.type) {
      case 'fact': {
        requireClaimReference(node.claim_revision_id, node.node_id, index, findings);
        if (node.evidence_link_revision_ids.length === 0) {
          findings.push(
            structuralFinding(
              'MISSING_CLAIM_LINK',
              'V1',
              'report_node',
              node.node_id,
              `fact 节点 ${node.node_id} 没有引用任何证据关系修订`,
              'add_evidence',
              [node.node_id],
            ),
          );
        }
        for (const linkId of node.evidence_link_revision_ids) {
          const link = index.evidence_links_by_id.get(linkId);
          if (link === undefined) {
            findings.push(
              structuralFinding(
                'MISSING_CLAIM_LINK',
                'V1',
                'evidence_link_revision',
                linkId,
                `fact 节点 ${node.node_id} 引用的证据关系修订未登记在快照中`,
                'add_evidence',
                [node.node_id, linkId],
              ),
            );
          } else if (link.claim_revision_id !== node.claim_revision_id) {
            findings.push(
              structuralFinding(
                'MISSING_CLAIM_LINK',
                'V1',
                'evidence_link_revision',
                linkId,
                `fact 节点 ${node.node_id} 引用的证据关系修订不属于其结论修订`,
                'add_evidence',
                [node.node_id, linkId],
              ),
            );
          }
        }
        break;
      }
      case 'inference': {
        requireClaimReference(node.claim_revision_id, node.node_id, index, findings);
        if (node.dependency_ids.length === 0) {
          findings.push(
            structuralFinding(
              'DANGLING_DEPENDENCY',
              'V0',
              'report_node',
              node.node_id,
              `inference 节点 ${node.node_id} 没有引用任何前提依赖（§4.4：推断必须能回到前提结论）`,
              'revise_claim',
              [node.node_id],
            ),
          );
        }
        for (const dependencyId of node.dependency_ids) {
          const dependency = index.claim_dependencies_by_id.get(dependencyId);
          if (dependency === undefined) {
            findings.push(
              structuralFinding(
                'DANGLING_DEPENDENCY',
                'V0',
                'claim_dependency',
                dependencyId,
                `inference 节点 ${node.node_id} 引用的前提依赖未登记在快照中`,
                'rerender',
                [node.node_id, dependencyId],
              ),
            );
          } else if (dependency.child_claim_revision_id !== node.claim_revision_id) {
            findings.push(
              structuralFinding(
                'DANGLING_DEPENDENCY',
                'V0',
                'claim_dependency',
                dependencyId,
                `inference 节点 ${node.node_id} 引用的前提依赖不指向该结论修订（依赖 child 端应为推断本身）`,
                'revise_claim',
                [node.node_id, dependencyId],
              ),
            );
          }
        }
        break;
      }
      case 'recommendation': {
        requireClaimReference(node.claim_revision_id, node.node_id, index, findings);
        break;
      }
      case 'conflict': {
        const distinctClaims = new Set(node.claim_revision_ids);
        if (distinctClaims.size < 2) {
          findings.push(
            structuralFinding(
              'CONFLICT_INVALID',
              'V2',
              'report_node',
              node.node_id,
              `conflict 节点 ${node.node_id} 至少需要两个不同结论（§6.1：呈现分歧而非单选一方）`,
              'show_conflict',
              [node.node_id],
            ),
          );
        }
        for (const claimRevisionId of node.claim_revision_ids) {
          requireClaimReference(claimRevisionId, node.node_id, index, findings);
        }
        if (node.evidence_link_revision_ids.length === 0) {
          findings.push(
            structuralFinding(
              'MISSING_CLAIM_LINK',
              'V1',
              'report_node',
              node.node_id,
              `conflict 节点 ${node.node_id} 没有引用任何证据关系修订`,
              'add_evidence',
              [node.node_id],
            ),
          );
        }
        for (const linkId of node.evidence_link_revision_ids) {
          const link = index.evidence_links_by_id.get(linkId);
          if (link === undefined) {
            findings.push(
              structuralFinding(
                'MISSING_CLAIM_LINK',
                'V1',
                'evidence_link_revision',
                linkId,
                `conflict 节点 ${node.node_id} 引用的证据关系修订未登记在快照中`,
                'add_evidence',
                [node.node_id, linkId],
              ),
            );
          } else if (!node.claim_revision_ids.includes(link.claim_revision_id)) {
            findings.push(
              structuralFinding(
                'MISSING_CLAIM_LINK',
                'V1',
                'evidence_link_revision',
                linkId,
                `conflict 节点 ${node.node_id} 引用的证据关系修订不属于其列出的结论`,
                'add_evidence',
                [node.node_id, linkId],
              ),
            );
          }
        }
        break;
      }
      case 'gap': {
        if (!snapshot.question_ids.includes(node.question_id)) {
          findings.push(
            structuralFinding(
              'GAP_INVALID',
              'V0',
              'question',
              node.question_id,
              `gap 节点 ${node.node_id} 引用的子问题不在快照问题清单内`,
              'mark_gap',
              [node.node_id],
            ),
          );
        }
        if (typeof node.reason !== 'string' || node.reason.trim().length === 0) {
          findings.push(
            structuralFinding(
              'GAP_INVALID',
              'V3',
              'report_node',
              node.node_id,
              `gap 节点 ${node.node_id} 缺少缺口原因（§6.1：gap 必须写明缺口）`,
              'mark_gap',
              [node.node_id],
            ),
          );
        }
        break;
      }
      case 'table': {
        const columnKeys = new Set<string>();
        for (const column of node.columns) {
          if (columnKeys.has(column.key)) {
            findings.push(
              structuralFinding(
                'TABLE_COLUMN_INVALID',
                'V0',
                'table_column',
                column.key,
                `table 节点 ${node.node_id} 的列 key 重复：${column.key}`,
                'rerender',
                [node.node_id],
              ),
            );
          }
          columnKeys.add(column.key);
        }
        for (let rowIndex = 0; rowIndex < node.rows.length; rowIndex += 1) {
          const row = node.rows[rowIndex];
          for (const cell of row) {
            // 承载事实的单元（声明了证据引用）必须绑定结论修订（§6.1 表格行）。
            if (
              cell.claim_revision_id === undefined &&
              cell.evidence_link_revision_ids !== undefined &&
              cell.evidence_link_revision_ids.length > 0
            ) {
              findings.push(
                structuralFinding(
                  'TABLE_CELL_UNBOUND',
                  'V1',
                  'table_cell',
                  `${node.node_id}[${rowIndex}].${cell.key}`,
                  `table 节点 ${node.node_id} 第 ${rowIndex} 行单元 ${cell.key} 声明了证据但未绑定结论修订`,
                  'add_evidence',
                  [node.node_id, cell.key],
                ),
              );
            }
            if (cell.claim_revision_id !== undefined) {
              requireClaimReference(cell.claim_revision_id, `${node.node_id}[${rowIndex}].${cell.key}`, index, findings, [
                node.node_id,
                cell.key,
              ]);
              for (const linkId of cell.evidence_link_revision_ids ?? []) {
                const link = index.evidence_links_by_id.get(linkId);
                if (link === undefined) {
                  findings.push(
                    structuralFinding(
                      'MISSING_CLAIM_LINK',
                      'V1',
                      'evidence_link_revision',
                      linkId,
                      `table 节点 ${node.node_id} 单元 ${cell.key} 引用的证据关系修订未登记在快照中`,
                      'add_evidence',
                      [node.node_id, cell.key, linkId],
                    ),
                  );
                } else if (link.claim_revision_id !== cell.claim_revision_id) {
                  findings.push(
                    structuralFinding(
                      'MISSING_CLAIM_LINK',
                      'V1',
                      'evidence_link_revision',
                      linkId,
                      `table 节点 ${node.node_id} 单元 ${cell.key} 引用的证据关系修订不属于其绑定的结论`,
                      'add_evidence',
                      [node.node_id, cell.key, linkId],
                    ),
                  );
                }
              }
            }
          }
        }
        break;
      }
      case 'heading':
      case 'connective': {
        // 结构元数据不承载未经登记的事实（§6.1）。注意：正文语义扫描（标题/摘要/
        // 表注/过渡句是否夹带新事实）属 V2 语义层（A16），结构检查不保证发现一切遗漏。
        const record = node as unknown as Record<string, unknown>;
        const forbidden = FACT_CARRYING_FIELDS.filter((field) => record[field] !== undefined);
        if (forbidden.length > 0) {
          findings.push(
            structuralFinding(
              'INVALID_NODE_SHAPE',
              'V0',
              'report_node',
              node.node_id,
              `${node.type} 节点 ${node.node_id} 携带事实承载字段：${forbidden.join(', ')}`,
              'rerender',
              [node.node_id],
            ),
          );
        }
        break;
      }
      default: {
        // 未知节点类型：类型层已约束 ReportNode 联合；运行期 JSON 输入需在此拒绝。
        findings.push(
          structuralFinding(
            'INVALID_NODE_SHAPE',
            'V0',
            'report_node',
            (node as { node_id?: string }).node_id ?? '',
            `未知节点类型：${String((node as { type?: string }).type)}`,
            'rerender',
            [],
          ),
        );
        break;
      }
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// CitationManifest（§6.2）
// ---------------------------------------------------------------------------

/**
 * 生成引用清单（§6.2：CitationManifest 由系统生成）。
 *   - 按节点顺序遍历；fact/inference/recommendation/conflict/table（承载事实单元）引用的
 *     结论修订按首次出现顺序确定性编号（从 1 开始）；
 *   - 同一 claim 在多个节点出现时合并 entry：evidence_link_revision_ids / anchor_ids
 *     按出现顺序去重合并，source_version_ids 由锚点经 index.anchors_by_id 解析后同样合并；
 *   - 编号属于报告修订，不作为全局身份（§6.2）。
 * 前提：树已通过 validateReportTree。引用了索引中不存在的 claim/link/anchor 时
 * 抛 VALIDATION_BLOCKED（reason='claim_not_in_index' / 'link_not_in_index' / 'anchor_not_in_index'）。
 */
export function buildCitationManifest(
  tree: ReportTree,
  reportRevisionId: string,
  index: ReportIndex,
): CitationManifest {
  if (typeof reportRevisionId !== 'string' || reportRevisionId.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '引用清单缺少 report_revision_id', {
      details: { reason: 'report_revision_id_required' },
    });
  }

  const entryByClaim = new Map<string, CitationEntry>();
  const entries: CitationEntry[] = [];

  const ensureEntry = (claimRevisionId: string): CitationEntry => {
    if (!index.claims_by_id.has(claimRevisionId)) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, '结论修订不在索引中，无法生成引用清单', {
        details: { reason: 'claim_not_in_index', claim_revision_id: claimRevisionId },
      });
    }
    let entry = entryByClaim.get(claimRevisionId);
    if (entry === undefined) {
      entry = {
        number: entries.length + 1,
        claim_revision_id: claimRevisionId,
        evidence_link_revision_ids: [],
        anchor_ids: [],
        source_version_ids: [],
      };
      entryByClaim.set(claimRevisionId, entry);
      entries.push(entry);
    }
    return entry;
  };

  const addLink = (entry: CitationEntry, linkId: string): void => {
    if (entry.evidence_link_revision_ids.includes(linkId)) {
      return;
    }
    const link = index.evidence_links_by_id.get(linkId);
    if (link === undefined) {
      throw new ResearchCoreError(VALIDATION_BLOCKED, '证据关系修订不在索引中，无法生成引用清单', {
        details: {
          reason: 'link_not_in_index',
          evidence_link_revision_id: linkId,
        },
      });
    }
    entry.evidence_link_revision_ids.push(linkId);
    for (const anchorId of link.anchor_ids) {
      if (entry.anchor_ids.includes(anchorId)) {
        continue;
      }
      const anchor = index.anchors_by_id.get(anchorId);
      if (anchor === undefined) {
        throw new ResearchCoreError(VALIDATION_BLOCKED, '锚点不在索引中，无法生成引用清单', {
          details: { reason: 'anchor_not_in_index', anchor_id: anchorId },
        });
      }
      entry.anchor_ids.push(anchorId);
      if (!entry.source_version_ids.includes(anchor.source_version_id)) {
        entry.source_version_ids.push(anchor.source_version_id);
      }
    }
  };

  for (const node of tree.nodes) {
    switch (node.type) {
      case 'fact': {
        const entry = ensureEntry(node.claim_revision_id);
        for (const linkId of node.evidence_link_revision_ids) {
          addLink(entry, linkId);
        }
        break;
      }
      case 'inference':
      case 'recommendation': {
        // 推断/推荐节点本身不携带证据链接；其依据通过前提依赖（§4.4）回溯，
        // 清单 entry 按当前信息登记（evidence links 为空），待契约冻结依赖回溯映射后扩展。
        ensureEntry(node.claim_revision_id);
        break;
      }
      case 'conflict': {
        for (const claimRevisionId of node.claim_revision_ids) {
          ensureEntry(claimRevisionId);
        }
        for (const linkId of node.evidence_link_revision_ids) {
          const link = index.evidence_links_by_id.get(linkId);
          if (link === undefined) {
            throw new ResearchCoreError(VALIDATION_BLOCKED, '证据关系修订不在索引中，无法生成引用清单', {
              details: { reason: 'link_not_in_index', evidence_link_revision_id: linkId },
            });
          }
          // 冲突证据按其所属结论归入对应 entry（链接绑定单一结论修订，§4.3）。
          addLink(ensureEntry(link.claim_revision_id), linkId);
        }
        break;
      }
      case 'table': {
        for (const row of node.rows) {
          for (const cell of row) {
            if (cell.claim_revision_id !== undefined) {
              const entry = ensureEntry(cell.claim_revision_id);
              for (const linkId of cell.evidence_link_revision_ids ?? []) {
                addLink(entry, linkId);
              }
            }
          }
        }
        break;
      }
      case 'heading':
      case 'connective':
      case 'gap':
      default:
        break;
    }
  }

  return {
    schema_version: '1.0',
    report_revision_id: reportRevisionId,
    entries,
  };
}

// ---------------------------------------------------------------------------
// ReportRevision（§6.2 / D06）
// ---------------------------------------------------------------------------

/** composeReportRevision 的元数据：身份与政策字段由服务记录（§6.2 写入口径）。 */
export interface ReportRevisionMeta {
  report_revision_id: string;
  project_id: string;
  validation_policy_id: string;
  review_level: ReviewLevel;
}

/**
 * 组装报告修订（§6.2）：tree_hash / citation_manifest_hash 以 canonical+stableHash 计算
 * （相同内容、不同键插入顺序得到相同 hash）；delivery_status='draft'
 * （report.compose 完成后仍是 draft，§8.2）；artifact_hash / validation_run_id
 * 留待渲染与验证流程登记。
 */
export function composeReportRevision(
  tree: ReportTree,
  manifest: CitationManifest,
  meta: ReportRevisionMeta,
): ReportRevision {
  if (typeof meta.report_revision_id !== 'string' || meta.report_revision_id.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告修订缺少 report_revision_id', {
      details: { reason: 'report_revision_id_required' },
    });
  }
  if (typeof meta.project_id !== 'string' || meta.project_id.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告修订缺少 project_id', {
      details: { reason: 'project_id_required' },
    });
  }
  if (typeof meta.validation_policy_id !== 'string' || meta.validation_policy_id.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告修订缺少 validation_policy_id', {
      details: { reason: 'validation_policy_required' },
    });
  }
  if (meta.review_level !== 'model_assisted' && meta.review_level !== 'human_reviewed_scoped') {
    throw new ResearchCoreError(VALIDATION_BLOCKED, `review_level 取值非法：${String(meta.review_level)}`, {
      details: { reason: 'invalid_review_level' },
    });
  }
  if (typeof tree.snapshot_id !== 'string' || tree.snapshot_id.length === 0) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '报告树缺少 snapshot_id', {
      details: { reason: 'snapshot_id_required' },
    });
  }
  if (manifest.report_revision_id !== meta.report_revision_id) {
    throw new ResearchCoreError(VALIDATION_BLOCKED, '引用清单所属的报告修订与元数据不一致', {
      details: {
        reason: 'manifest_report_revision_mismatch',
        manifest_report_revision_id: manifest.report_revision_id,
        report_revision_id: meta.report_revision_id,
      },
    });
  }

  return {
    report_revision_id: meta.report_revision_id,
    project_id: meta.project_id,
    snapshot_id: tree.snapshot_id,
    tree_hash: stableHash(tree),
    citation_manifest_hash: stableHash(manifest),
    validation_policy_id: meta.validation_policy_id,
    delivery_status: 'draft',
    review_level: meta.review_level,
  };
}
