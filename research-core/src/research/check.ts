// 报告产物的确定性复核（V1/V4 的最小子集；不是完整验证服务）。
//
// 只检查可以机械判断的内容：
//   - 树与引用清单的 hash 与报告修订记录一致（输入未在登记后被改动）；
//   - 产物字节 hash 与报告修订记录一致（V4）；
//   - 引用清单中每个锚点都能从数据库读回，并对块原文重新核对 span/引文/hash（V1）；
//   - 锚点的资料版本属于快照；
//   - 正文中出现的引用编号与清单完全对应：不多、不少（V1“实际渲染引用”）。
// 不检查语义支持（V2）、问题覆盖与来源独立性（V3）；这些需要模型或人工复核。

import type { DatabaseSync } from 'node:sqlite';

import { verifyAnchor } from '../anchor.ts';
import { stableHash } from '../canonical.ts';
import { ResearchCoreError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import type {
  CitationManifest,
  ReportRevision,
  ReportTree,
  ResearchSnapshot,
  ValidationFinding,
} from '../types.ts';
import { getAnchor, getBlock } from './store.ts';

export interface ReportCheckInput {
  project_id: string;
  revision: ReportRevision;
  tree: ReportTree;
  manifest: CitationManifest;
  snapshot: ResearchSnapshot;
  /** 渲染后的 Markdown 正文（产物字节的 UTF-8 文本）。 */
  markdown: string;
}

function finding(
  code: string,
  layer: ValidationFinding['layer'],
  targetType: string,
  targetId: string,
  message: string,
  repair: ValidationFinding['repair_action'],
  refs: string[] = [],
): ValidationFinding {
  return {
    code,
    layer,
    severity: 'blocks_delivery',
    target_type: targetType,
    target_revision_id: targetId,
    message,
    repair_action: repair,
    evidence_refs: refs,
  };
}

/** 提取正文中未转义的引用编号 [n]（`\[` 开头的是被转义的普通文本）。 */
export function citedNumbers(markdown: string): Set<number> {
  const found = new Set<number>();
  for (const m of markdown.matchAll(/(^|[^\\])\[(\d+)\]/g)) {
    found.add(Number(m[2]));
  }
  return found;
}

export function checkReportArtifact(db: DatabaseSync, input: ReportCheckInput): ValidationFinding[] {
  const { revision, tree, manifest, snapshot, markdown } = input;
  const rrId = revision.report_revision_id;
  const findings: ValidationFinding[] = [];

  if (snapshot.state !== 'sealed' || revision.snapshot_id !== snapshot.snapshot_id) {
    findings.push(finding('SNAPSHOT_NOT_BOUND', 'V0', 'report_revision', rrId, '报告未绑定到已封存的快照', 'rerender'));
  }
  if (stableHash(tree) !== revision.tree_hash) {
    findings.push(finding('TREE_HASH_MISMATCH', 'V1', 'report_revision', rrId, '报告树与登记的 tree_hash 不一致', 'rerender'));
  }
  if (stableHash(manifest) !== revision.citation_manifest_hash) {
    findings.push(
      finding('CITATION_MANIFEST_HASH_MISMATCH', 'V1', 'report_revision', rrId, '引用清单与登记的 hash 不一致', 'rerender'),
    );
  }
  if (revision.artifact_hash === undefined || sha256Hex(markdown) !== revision.artifact_hash) {
    findings.push(finding('ARTIFACT_HASH_MISMATCH', 'V4', 'report_revision', rrId, '产物字节与登记的 artifact_hash 不一致', 'rerender'));
  }

  for (const entry of manifest.entries) {
    for (const anchorId of entry.anchor_ids) {
      const anchor = getAnchor(db, input.project_id, anchorId);
      if (!anchor) {
        findings.push(finding('ANCHOR_NOT_FOUND', 'V1', 'evidence_anchor', anchorId, `引用 [${entry.number}] 的锚点不存在`, 'repair_anchor'));
        continue;
      }
      const block = getBlock(db, input.project_id, anchor.block_id);
      if (!block) {
        findings.push(finding('BLOCK_NOT_FOUND', 'V1', 'evidence_anchor', anchorId, `引用 [${entry.number}] 的原文块不存在`, 'repair_anchor'));
        continue;
      }
      try {
        verifyAnchor(anchor, block.text);
      } catch (error) {
        const reason = error instanceof ResearchCoreError ? error.message : String(error);
        findings.push(
          finding('ANCHOR_MISMATCH', 'V1', 'evidence_anchor', anchorId, `引用 [${entry.number}] 与原文不符：${reason}`, 'repair_anchor', [
            anchor.block_id,
          ]),
        );
      }
      if (!snapshot.source_version_ids.includes(anchor.source_version_id)) {
        findings.push(
          finding('ANCHOR_OUTSIDE_SNAPSHOT', 'V1', 'evidence_anchor', anchorId, `引用 [${entry.number}] 的资料版本不在快照内`, 'repair_anchor'),
        );
      }
    }
  }

  const expected = new Set(manifest.entries.map((e) => e.number));
  const rendered = citedNumbers(markdown);
  for (const n of expected) {
    if (!rendered.has(n)) {
      findings.push(finding('CITATION_NOT_RENDERED', 'V1', 'report_revision', rrId, `引用 [${n}] 未出现在正文`, 'rerender'));
    }
  }
  for (const n of rendered) {
    if (!expected.has(n)) {
      findings.push(finding('CITATION_UNKNOWN', 'V1', 'report_revision', rrId, `正文出现清单中不存在的引用 [${n}]`, 'rerender'));
    }
  }
  return findings;
}
