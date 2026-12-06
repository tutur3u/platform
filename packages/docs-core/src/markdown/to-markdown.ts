import {
  escapeLineStart,
  escapeMarkdownText,
  imageMarkdown,
  markdownDestination,
  serializeInline,
} from './to-markdown-inline';
import type { DocNode } from './types';
import { safeDocumentUrl } from './url';

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

function paragraphMarkdown(node: DocNode): string {
  return serializeInline(node.content ?? [])
    .split('\n')
    .map(escapeLineStart)
    .join('\n');
}

function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `${prefix}${line}` : line))
    .join('\n');
}

function listItemMarkdown(item: DocNode, marker: string): string {
  const children = item.content ?? [];
  const continuation = ' '.repeat(marker.length + 1);
  const parts: string[] = [];
  let tight = true;

  children.forEach((child, index) => {
    const text = blockMarkdown(child);
    if (index === 0) {
      const [first = '', ...rest] = text.split('\n');
      const body = [
        first,
        ...rest.map((line) => (line ? continuation + line : line)),
      ];
      parts.push(`${marker} ${body.join('\n')}`.trimEnd());
      return;
    }
    // A second paragraph needs a blank line; a nested list can stay tight.
    if (!LIST_TYPES.has(child.type ?? '')) tight = false;
    parts.push(indent(text, continuation));
  });

  if (parts.length === 0) return marker;
  return parts.join(tight ? '\n' : '\n\n');
}

function listMarkdown(node: DocNode): string {
  const items = node.content ?? [];
  const start = Number(node.attrs?.start);
  const first = Number.isInteger(start) && start >= 0 ? start : 1;
  const rendered = items.map((item, index) => {
    if (node.type === 'orderedList') {
      return listItemMarkdown(item, `${first + index}.`);
    }
    if (node.type === 'taskList' || item.type === 'taskItem') {
      return listItemMarkdown(
        item,
        item.attrs?.checked === true ? '- [x]' : '- [ ]'
      );
    }
    return listItemMarkdown(item, '-');
  });
  const loose = rendered.some((item) => item.includes('\n\n'));
  return rendered.join(loose ? '\n\n' : '\n');
}

function codeBlockMarkdown(node: DocNode): string {
  const code = (node.content ?? []).map((child) => child.text ?? '').join('');
  const runs = code.match(/`{3,}/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 2);
  const fence = '`'.repeat(longest + 1);
  const raw = node.attrs?.language;
  const language =
    typeof raw === 'string' ? raw.replace(/[^\w#+.-]/g, '').slice(0, 40) : '';
  return `${fence}${language}\n${code}\n${fence}`;
}

const WHITESPACE_CHAR = /\s/;

/** Collapses whitespace runs containing newlines into a single space and trims ends in O(n). */
export function collapseNewlineWhitespace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && WHITESPACE_CHAR.test(value[start]!)) start += 1;
  while (end > start && WHITESPACE_CHAR.test(value[end - 1]!)) end -= 1;
  let result = '';
  let index = start;
  while (index < end) {
    if (!WHITESPACE_CHAR.test(value[index]!)) {
      const textStart = index;
      while (index < end && !WHITESPACE_CHAR.test(value[index]!)) index += 1;
      result += value.slice(textStart, index);
    } else {
      const wsStart = index;
      let hasNewline = false;
      while (index < end && WHITESPACE_CHAR.test(value[index]!)) {
        if (value[index] === '\n') hasNewline = true;
        index += 1;
      }
      result += hasNewline ? ' ' : value.slice(wsStart, index);
    }
  }
  return result;
}

function cellMarkdown(cell: DocNode): string {
  return collapseNewlineWhitespace(
    (cell.content ?? [])
      .map((block) =>
        block.type === 'paragraph' || block.type === 'heading'
          ? serializeInline(block.content ?? [], ' ')
          : blockMarkdown(block)
      )
      .join(' ')
  );
}

function tableMarkdown(node: DocNode): string {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map(cellMarkdown)
  );
  if (rows.length === 0) return '';
  const width = Math.max(1, ...rows.map((row) => row.length));
  const fill = (row: string[]) =>
    Array.from({ length: width }, (_, index) => row[index] ?? '');
  const line = (row: string[]) => `| ${fill(row).join(' | ')} |`;
  const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
  return [line(rows[0]!), separator, ...rows.slice(1).map(line)].join('\n');
}

function mediaLink(label: string, src: unknown): string {
  const href = safeDocumentUrl(src, 'link');
  return href ? `[${label}](${markdownDestination(href)})` : '';
}

function blockMarkdown(node: DocNode): string {
  switch (node.type) {
    case 'paragraph':
      return paragraphMarkdown(node);
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
      const text = serializeInline(node.content ?? [], ' ');
      return `${'#'.repeat(level)} ${text}`.trimEnd();
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listMarkdown(node);
    case 'blockquote':
      return blocksMarkdown(node.content ?? [])
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'codeBlock':
      return codeBlockMarkdown(node);
    case 'horizontalRule':
      return '---';
    case 'table':
      return tableMarkdown(node);
    case 'image':
    case 'imageResize':
      return imageMarkdown(node.attrs);
    case 'video':
      return mediaLink('Video', node.attrs?.src);
    case 'youtube':
      return mediaLink('YouTube', node.attrs?.src);
    case 'detailsSummary':
    case 'toggleSummary':
      return `**${serializeInline(node.content ?? [], ' ')}**`;
    case 'citationBibliography':
      return '';
    case 'text':
      return escapeMarkdownText(node.text ?? '');
    default:
      return blocksMarkdown(node.content ?? []);
  }
}

function blocksMarkdown(nodes: DocNode[]): string {
  return nodes
    .map(blockMarkdown)
    .filter((block) => block.trim() !== '')
    .join('\n\n');
}

/**
 * Converts stored TipTap JSON to GitHub Flavored Markdown. Marks without a
 * GFM form (underline, highlight, color, sub/superscript) export as plain
 * text so any GFM renderer shows the same result.
 */
export function documentToMarkdown(doc: DocNode | null | undefined): string {
  if (!doc) return '';
  const body =
    doc.type === 'doc' ? blocksMarkdown(doc.content ?? []) : blockMarkdown(doc);
  return body ? `${body}\n` : '';
}
