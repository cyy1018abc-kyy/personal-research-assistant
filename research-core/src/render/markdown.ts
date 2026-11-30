// ReportTree → 受约束 Markdown（§6.1 先结构化再渲染）。
//
// 规则：
//   - 事实/推断/建议节点的措辞一律取自登记的结论修订 statement，渲染器不扩写事实；
//   - 引用编号取自 CitationManifest（编号属于报告修订）；推断与建议另列其前提依赖的编号；
//   - 所有来自资料或结论的文本都做 Markdown 转义，不输出原始 HTML（E11）；
//   - 末尾“引用”一节逐条给出资料标签、所在小节与逐字引文，供人工回到原文核对。

import type {
  CitationManifest,
  ClaimDependency,
  ClaimRevision,
  EpistemicStatus,
  EvidenceAnchor,
  EvidenceLinkRevision,
  ReportTree,
  ReviewLevel,
  DeliveryStatus,
} from '../types.ts';

export interface SourceLabel {
  /** 简短标签，如 “A”。 */
  label: string;
  /** 资料标题。 */
  title: string;
  version_label: string;
}

export interface RenderContext {
  title: string;
  claims_by_id: ReadonlyMap<string, ClaimRevision>;
  evidence_links_by_id: ReadonlyMap<string, EvidenceLinkRevision>;
  anchors_by_id: ReadonlyMap<string, EvidenceAnchor>;
  dependencies: readonly ClaimDependency[];
  /** source_version_id → 标签。 */
  sources: ReadonlyMap<string, SourceLabel>;
  /** anchor_id → 所在小节标题（可缺省）。 */
  anchor_sections: ReadonlyMap<string, string | null>;
  /** question_id → 问题文本。 */
  questions: ReadonlyMap<string, string>;
  delivery_status: DeliveryStatus;
  review_level: ReviewLevel;
  report_revision_id: string;
  snapshot_manifest_hash: string;
}

const STATUS_LABEL: Record<EpistemicStatus, string> = {
  supported: '有支持',
  disputed: '有分歧',
  insufficient: '待复核',
  derived: '推断（前提完整）',
};

const DELIVERY_LABEL: Record<DeliveryStatus, string> = {
  draft: '草稿，未经语义复核',
  delivered_complete: '完整交付',
  delivered_partial: '阶段交付',
  blocked: '阻断',
};

/** 按资料标签、块序号、码点起点排序锚点，使引文按原文顺序列出。 */
function compareAnchorPosition(
  sources: ReadonlyMap<string, SourceLabel>,
): (a: EvidenceAnchor, b: EvidenceAnchor) => number {
  const ordinal = (x: EvidenceAnchor): number =>
    x.locator.kind === 'pdf_page' ? x.locator.page_index : x.locator.block_ordinal;
  return (a, b) => {
    const la = sources.get(a.source_version_id)?.label ?? a.source_version_id;
    const lb = sources.get(b.source_version_id)?.label ?? b.source_version_id;
    if (la !== lb) {
      return la < lb ? -1 : 1;
    }
    return ordinal(a) - ordinal(b) || a.span.start - b.span.start;
  };
}

/** 转义 Markdown 与 HTML 特殊字符；保留中文标点与换行。 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([`*_[\]|#~])/g, '\\$1')
    .replace(/\n/g, ' ');
}

export function renderReportMarkdown(
  tree: ReportTree,
  manifest: CitationManifest,
  ctx: RenderContext,
): string {
  const numberOf = new Map<string, number>(manifest.entries.map((e) => [e.claim_revision_id, e.number]));
  const cite = (claimRevisionId: string): string => {
    const n = numberOf.get(claimRevisionId);
    return n === undefined ? '' : `[${n}]`;
  };
  const statement = (claimRevisionId: string): string =>
    escapeMarkdown(ctx.claims_by_id.get(claimRevisionId)?.statement ?? '');
  const basis = (claimRevisionId: string): string => {
    const parents = ctx.dependencies
      .filter((d) => d.child_claim_revision_id === claimRevisionId)
      .map((d) => numberOf.get(d.parent_claim_revision_id))
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b);
    return parents.length === 0 ? '' : `（依据 ${parents.map((n) => `[${n}]`).join('')}）`;
  };

  const out: string[] = [];
  out.push(`# ${escapeMarkdown(ctx.title)}`, '');
  out.push(
    ctx.delivery_status === 'draft'
      ? '> 交付状态：草稿。语义复核尚未执行：引用只经过逐字原文与 hash 核对，不代表结论已被证实。各结论状态见“引用”一节。'
      : `> 交付状态：${DELIVERY_LABEL[ctx.delivery_status]}。复核方式：${
          ctx.review_level === 'human_reviewed_scoped' ? '人工复核（限定范围）' : '模型辅助'
        }。各结论状态见“引用”一节。`,
    '',
  );

  let inList = false;
  const endList = (): void => {
    if (inList) {
      out.push('');
      inList = false;
    }
  };
  const item = (line: string): void => {
    inList = true;
    out.push(`- ${line}`);
  };

  for (const node of tree.nodes) {
    switch (node.type) {
      case 'heading':
        endList();
        out.push(`## ${escapeMarkdown(node.text)}`, '');
        break;
      case 'connective':
        endList();
        out.push(escapeMarkdown(node.text), '');
        break;
      case 'fact':
        item(`${statement(node.claim_revision_id)}${cite(node.claim_revision_id)}`);
        break;
      case 'inference':
        item(`**推断**：${statement(node.claim_revision_id)}${cite(node.claim_revision_id)}${basis(node.claim_revision_id)}`);
        break;
      case 'recommendation':
        item(`**建议**：${statement(node.claim_revision_id)}${cite(node.claim_revision_id)}${basis(node.claim_revision_id)}`);
        break;
      case 'conflict':
        item(
          `**分歧**：${node.claim_revision_ids.map((id) => `${statement(id)}${cite(id)}`).join('；')}`,
        );
        break;
      case 'gap': {
        const q = ctx.questions.get(node.question_id);
        item(`**资料缺口**${q ? `（${escapeMarkdown(q)}）` : ''}：${escapeMarkdown(node.reason)}`);
        break;
      }
      case 'table': {
        endList();
        if (node.caption) {
          out.push(`**${escapeMarkdown(node.caption)}**`, '');
        }
        out.push(`| ${node.columns.map((c) => escapeMarkdown(c.label)).join(' | ')} |`);
        out.push(`| ${node.columns.map(() => '---').join(' | ')} |`);
        for (const row of node.rows) {
          const byKey = new Map(row.map((cell) => [cell.key, cell]));
          const cells = node.columns.map((c) => {
            const cell = byKey.get(c.key);
            if (!cell) {
              return '';
            }
            return `${escapeMarkdown(cell.value)}${cell.claim_revision_id ? cite(cell.claim_revision_id) : ''}`;
          });
          out.push(`| ${cells.join(' | ')} |`);
        }
        out.push('');
        break;
      }
      default:
        break;
    }
  }
  endList();

  out.push('## 引用', '');
  for (const entry of manifest.entries) {
    const claim = ctx.claims_by_id.get(entry.claim_revision_id);
    const status = claim ? STATUS_LABEL[claim.epistemic_status] : '未知';
    const kind =
      claim?.kind === 'inference' ? '推断' : claim?.kind === 'recommendation' ? '建议' : '资料陈述';
    out.push(`- **[${entry.number}]** ${statement(entry.claim_revision_id)}（${kind}；${status}）`);
    const anchors = entry.anchor_ids
      .map((id) => ctx.anchors_by_id.get(id))
      .filter((a): a is EvidenceAnchor => a !== undefined)
      .sort(compareAnchorPosition(ctx.sources));
    for (const anchor of anchors) {
      const anchorId = anchor.anchor_id;
      const src = ctx.sources.get(anchor.source_version_id);
      const section = ctx.anchor_sections.get(anchorId);
      const where = [
        src ? `资料 ${escapeMarkdown(src.label)}（${escapeMarkdown(src.title)}，${escapeMarkdown(src.version_label)}）` : '未知资料',
        section ? escapeMarkdown(section) : null,
      ]
        .filter(Boolean)
        .join(' · ');
      out.push(`  - ${where}：“${escapeMarkdown(anchor.quote)}”`);
    }
    const parents = basis(entry.claim_revision_id);
    if (entry.anchor_ids.length === 0 && parents) {
      out.push(`  - 由其他结论推出${parents}`);
    }
  }
  out.push('');
  out.push('---', '');
  out.push(
    `报告修订 \`${ctx.report_revision_id}\` · 快照 manifest \`${ctx.snapshot_manifest_hash.slice(0, 12)}\``,
    '',
  );
  return out.join('\n');
}
