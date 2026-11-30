// Markdown → 稳定原文块（P2 摄入的解析输入）。
//
// 最小解析器：只识别 ATX 标题、段落、列表项、引用块与围栏代码块，足以把
// samples/ 与手写笔记切成可引用的块。块文本为规范化文本（NFC、LF）：
//   - 标题去掉前导 `#` 与空白；列表项去掉项目符号；引用块去掉 `> `；
//   - 段落内部的换行保留为 LF，不折叠内部空格（与 DDL document_block.text 口径一致）。
// locator 使用 text_block（块序号 + 展示用起始行号）；source_map 记录 1 起的行范围。
// 不处理 setext 标题、表格、嵌套列表缩进语义与 HTML；这些内容按段落原样保留。

import type { IngestBlockInput } from '../sources.ts';

export interface ParsedMarkdown {
  /** 规范化后的全文（NFC、LF）。 */
  normalized: string;
  blocks: IngestBlockInput[];
}

/** 解析器构建标识：写入 ParseRevision.parser_build；修改解析规则时必须递增。 */
export const MARKDOWN_PARSER_BUILD = 'md-blocks@1';
/** 规范化版本：NFC + LF。 */
export const MARKDOWN_NORMALIZER_VERSION = 'nfc-lf@1';

const HEADING_RE = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const LIST_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const QUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
const FENCE_RE = /^[ \t]*(```|~~~)/;

/** NFC + 统一换行为 LF。 */
export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n').normalize('NFC');
}

export function parseMarkdown(text: string): ParsedMarkdown {
  const normalized = normalizeText(text);
  const lines = normalized.split('\n');
  const blocks: IngestBlockInput[] = [];

  const push = (blockType: string, blockText: string, lineStart: number, lineEnd: number): void => {
    if (blockText.trim().length === 0) {
      return;
    }
    const ordinal = blocks.length;
    blocks.push({
      ordinal,
      block_type: blockType,
      text: blockText,
      locator: { kind: 'text_block', block_ordinal: ordinal, display_line_start: lineStart },
      source_map: { line_start: lineStart, line_end: lineEnd },
    });
  };

  let paragraph: string[] = [];
  let paragraphStart = 0;
  let quote: string[] = [];
  let quoteStart = 0;

  const flushParagraph = (endLine: number): void => {
    if (paragraph.length > 0) {
      push('paragraph', paragraph.join('\n'), paragraphStart, endLine);
      paragraph = [];
    }
  };
  const flushQuote = (endLine: number): void => {
    if (quote.length > 0) {
      push('blockquote', quote.join('\n'), quoteStart, endLine);
      quote = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const lineNo = i + 1;

    const fence = FENCE_RE.exec(line);
    if (fence) {
      flushParagraph(lineNo - 1);
      flushQuote(lineNo - 1);
      const marker = fence[1] as string;
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !(lines[j] as string).trimStart().startsWith(marker)) {
        body.push(lines[j] as string);
        j += 1;
      }
      push('code', body.join('\n'), lineNo, Math.min(j + 1, lines.length));
      i = j;
      continue;
    }

    if (line.trim().length === 0) {
      flushParagraph(lineNo - 1);
      flushQuote(lineNo - 1);
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushParagraph(lineNo - 1);
      flushQuote(lineNo - 1);
      push(`heading_${(heading[1] as string).length}`, heading[2] as string, lineNo, lineNo);
      continue;
    }

    const quoted = QUOTE_RE.exec(line);
    if (quoted) {
      flushParagraph(lineNo - 1);
      if (quote.length === 0) {
        quoteStart = lineNo;
      }
      quote.push(quoted[1] as string);
      continue;
    }
    flushQuote(lineNo - 1);

    const item = LIST_RE.exec(line);
    if (item) {
      flushParagraph(lineNo - 1);
      push('list_item', item[1] as string, lineNo, lineNo);
      continue;
    }

    if (paragraph.length === 0) {
      paragraphStart = lineNo;
    }
    paragraph.push(line);
  }
  flushParagraph(lines.length);
  flushQuote(lines.length);

  return { normalized, blocks };
}

/**
 * 截取 Markdown 中以 headingText 为标题的一节（含该标题行），直到下一个同级或更高级标题。
 * 用于从一份文件中分出多份资料（如 samples/STARTER.md 中的资料 A / 资料 B）。
 * 找不到或匹配多处时抛 Error。
 */
export function extractMarkdownSection(text: string, headingText: string): string {
  const lines = normalizeText(text).split('\n');
  const wanted = normalizeText(headingText).trim();
  const starts: { index: number; level: number }[] = [];
  let inFence = false;
  const headingAt: ({ level: number; text: string } | null)[] = lines.map((line) => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return null;
    }
    if (inFence) {
      return null;
    }
    const m = HEADING_RE.exec(line);
    return m ? { level: (m[1] as string).length, text: (m[2] as string).trim() } : null;
  });
  headingAt.forEach((h, index) => {
    if (h !== null && h.text === wanted) {
      starts.push({ index, level: h.level });
    }
  });
  if (starts.length !== 1) {
    throw new Error(`标题 “${headingText}” 应恰好出现一次，实际 ${starts.length} 次`);
  }
  const { index: start, level } = starts[0] as { index: number; level: number };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const h = headingAt[i];
    if (h != null && h.level <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n').replace(/\n+$/, '\n');
}
