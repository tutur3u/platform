import type { DocMark, DocNode } from './types';
import { safeDocumentUrl } from './url';

/** Marks GFM can express; anything else is exported as plain text. */
const WRAPPING_MARKS: Record<string, string> = {
  bold: '**',
  italic: '*',
  strike: '~~',
};

export function escapeMarkdownText(text: string): string {
  return text
    .replace(/[\\`*_[\]<>~|]/g, '\\$&')
    .replace(/&(?=#?[a-z0-9]+;)/gi, '\\&');
}

/** Escapes characters that would start a block construct at a line start. */
export function escapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)([>+-])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(\d+)([.)])(?=\s|$)/, '$1$2\\$3')
    .replace(/^(\s*)(=+|-{2,})(\s*)$/, '$1\\$2$3');
}

function codeSpan(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

export function markdownDestination(url: string): string {
  return /[\s()<>]/.test(url)
    ? `<${url.replace(/[<>]/g, (char) => encodeURIComponent(char))}>`
    : url;
}

function linkTitle(title: unknown): string {
  return typeof title === 'string' && title
    ? ` "${title.replace(/["\\]/g, '\\$&')}"`
    : '';
}

export function imageMarkdown(attrs: Record<string, unknown> = {}): string {
  const src = safeDocumentUrl(attrs.src, 'image');
  const alt = typeof attrs.alt === 'string' ? attrs.alt : '';
  if (!src) return escapeMarkdownText(alt);
  return `![${escapeMarkdownText(alt)}](${markdownDestination(src)}${linkTitle(attrs.title)})`;
}

const WHITESPACE_CHAR = /\s/;

function splitSurroundingWhitespace(text: string): {
  leading: string;
  core: string;
  trailing: string;
} {
  let start = 0;
  while (start < text.length && WHITESPACE_CHAR.test(text[start]!)) start += 1;
  let end = text.length;
  while (end > start && WHITESPACE_CHAR.test(text[end - 1]!)) end -= 1;
  return {
    leading: text.slice(0, start),
    core: text.slice(start, end),
    trailing: text.slice(end),
  };
}

function wrapText(text: string, marks: DocMark[] = []): string {
  if (!text) return '';
  const names = new Set(marks.map((mark) => mark.type));
  if (names.has('code')) return codeSpan(text);

  const { leading, core, trailing } = splitSurroundingWhitespace(text);
  if (!core) return text;

  let result = escapeMarkdownText(core);
  for (const [name, delimiter] of Object.entries(WRAPPING_MARKS)) {
    if (names.has(name)) result = `${delimiter}${result}${delimiter}`;
  }
  return `${leading}${result}${trailing}`;
}

function citationText(attrs: Record<string, unknown> = {}): string {
  const snapshot = attrs.snapshot as Record<string, unknown> | undefined;
  const source = (snapshot?.work ?? snapshot?.fields) as
    | Record<string, unknown>
    | undefined;
  const title = typeof source?.title === 'string' ? source.title : '';
  return escapeMarkdownText(title ? `(${title})` : '(citation)');
}

function inlineNodeMarkdown(node: DocNode, lineBreak: string): string {
  switch (node.type) {
    case 'text':
      return wrapText(
        node.text ?? '',
        node.marks?.filter((mark) => mark.type !== 'link')
      );
    case 'hardBreak':
      return lineBreak;
    case 'mention': {
      const name = node.attrs?.displayName;
      return escapeMarkdownText(
        typeof name === 'string' && name ? `@${name}` : '@mention'
      );
    }
    case 'image':
    case 'imageResize':
      return imageMarkdown(node.attrs);
    case 'citation':
      return citationText(node.attrs);
    default:
      return serializeInline(node.content ?? [], lineBreak);
  }
}

function linkHref(node: DocNode): string | null {
  const link = node.marks?.find((mark) => mark.type === 'link');
  return link ? safeDocumentUrl(link.attrs?.href, 'link') : null;
}

/**
 * Serializes inline children. Consecutive nodes sharing a link become one
 * link so differently formatted words inside it stay a single anchor.
 */
export function serializeInline(nodes: DocNode[], lineBreak = '\\\n'): string {
  let result = '';
  let index = 0;
  while (index < nodes.length) {
    const node = nodes[index]!;
    const href = linkHref(node);
    if (!href) {
      result += inlineNodeMarkdown(node, lineBreak);
      index += 1;
      continue;
    }
    let label = '';
    while (index < nodes.length && linkHref(nodes[index]!) === href) {
      label += inlineNodeMarkdown(nodes[index]!, lineBreak);
      index += 1;
    }
    result += `[${label || escapeMarkdownText(href)}](${markdownDestination(href)})`;
  }
  return result;
}
