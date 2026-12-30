import {
  buildCheckedChatLink,
  decodeChatCharacterReferences,
  extractNamedHostsFromText,
  formatCheckedLinkLabel,
  labelDisplaysRealHost,
  resolveChatDisplayContent,
} from './chatMarkdownSafety';
import type {
  ChatMarkdownBlock,
  ChatMarkdownInline,
  ChatMarkdownListItem,
} from './threadTypes';

export {
  buildCheckedChatLink,
  decodeChatCharacterReferences,
  extractNamedHostsFromText,
  formatCheckedLinkLabel,
  labelDisplaysRealHost,
  resolveChatDisplayContent,
};

const MAX_PARSE_LENGTH = 20_000;
const MAX_BLOCKS = 400;
const MAX_INLINE_DEPTH = 4;
const MAX_LIST_DEPTH = 4;

const BARE_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

function appendText(out: ChatMarkdownInline[], chunk: string): void {
  if (chunk.length === 0) return;
  const last = out[out.length - 1];
  if (last && last.type === 'text') {
    out[out.length - 1] = { type: 'text', text: last.text + chunk };
  } else {
    out.push({ type: 'text', text: chunk });
  }
}

function parsePlainWithAutolinks(text: string): ChatMarkdownInline[] {
  const out: ChatMarkdownInline[] = [];
  BARE_URL_PATTERN.lastIndex = 0;
  let last = 0;
  let match = BARE_URL_PATTERN.exec(text);
  while (match !== null) {
    const raw = match[0];
    const start = match.index;
    const cleaned = raw.replace(TRAILING_PUNCTUATION, '');
    const trailing = raw.slice(cleaned.length);
    const checked = buildCheckedChatLink(cleaned, cleaned);
    if (checked) {
      if (start > last) appendText(out, text.slice(last, start));
      out.push({ type: 'link', link: checked });
      if (trailing.length > 0) appendText(out, trailing);
    } else {
      appendText(out, text.slice(last, start + raw.length));
    }
    last = start + raw.length;
    match = BARE_URL_PATTERN.exec(text);
  }
  if (last < text.length) appendText(out, text.slice(last));
  return out;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch);
}

function findMatchingDelimiter(
  text: string,
  from: number,
  delimiter: string,
  requireBoundaryAfter: boolean
): number {
  let idx = from;
  while (idx <= text.length - delimiter.length) {
    if (text[idx] === '\\') {
      idx += 2;
      continue;
    }
    if (text.startsWith(delimiter, idx)) {
      if (
        delimiter.length === 1 &&
        text[idx + 1] === delimiter &&
        (delimiter === '*' || delimiter === '_')
      ) {
        idx += 2;
        continue;
      }
      if (!requireBoundaryAfter || !isWordChar(text[idx + delimiter.length])) {
        return idx;
      }
    }
    idx += 1;
  }
  return -1;
}

function parseInline(text: string, depth: number): ChatMarkdownInline[] {
  if (depth >= MAX_INLINE_DEPTH || text.length === 0) {
    return parsePlainWithAutolinks(text);
  }

  const out: ChatMarkdownInline[] = [];
  let i = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      const segment = text.slice(plainStart, end);
      for (const node of parsePlainWithAutolinks(segment)) {
        if (node.type === 'text') {
          appendText(out, node.text);
        } else {
          out.push(node);
        }
      }
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped ASCII punctuation.
    if (
      ch === '\\' &&
      i + 1 < text.length &&
      /[\\`*_{}[\]()#+\-.!~<>]/.test(text[i + 1] ?? '')
    ) {
      flushPlain(i);
      appendText(out, text[i + 1] ?? '');
      i += 2;
      plainStart = i;
      continue;
    }

    // Inline code (`...`).
    if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        out.push({ type: 'code', code: text.slice(i + 1, close) });
        i = close + 1;
        plainStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // Markdown image `![alt](url)`: never loads images; show alt text (or literal if empty).
    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = text.indexOf(']', i + 2);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          flushPlain(i);
          const alt = text.slice(i + 2, closeBracket).trim();
          if (alt.length > 0) {
            appendText(out, alt);
          } else {
            appendText(out, text.slice(i, closeParen + 1));
          }
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
      i += 1;
      continue;
    }

    // Markdown link `[label](href)`.
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const href = text.slice(closeBracket + 2, closeParen).trim();
          const checked = buildCheckedChatLink(href, label);
          if (checked) {
            flushPlain(i);
            out.push({ type: 'link', link: checked });
            i = closeParen + 1;
            plainStart = i;
            continue;
          }
          // Disallowed scheme or malformed URL: keep label/raw safely as plain text.
          flushPlain(i);
          appendText(out, text.slice(i, closeParen + 1));
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
      i += 1;
      continue;
    }

    // Angle-bracket autolink `<https://...>`.
    if (ch === '<') {
      const closeAngle = text.indexOf('>', i + 1);
      if (closeAngle > i + 1) {
        const inner = text.slice(i + 1, closeAngle);
        if (/^https?:\/\//i.test(inner)) {
          const checked = buildCheckedChatLink(inner, inner);
          if (checked) {
            flushPlain(i);
            out.push({ type: 'link', link: checked });
            i = closeAngle + 1;
            plainStart = i;
            continue;
          }
        }
      }
      i += 1;
      continue;
    }

    // Bold (`**...**` or `__...__`).
    if (
      (ch === '*' && text[i + 1] === '*') ||
      (ch === '_' && text[i + 1] === '_' && !isWordChar(text[i - 1]))
    ) {
      const delim = ch === '*' ? '**' : '__';
      const close = findMatchingDelimiter(text, i + 2, delim, ch === '_');
      if (close > i + 2) {
        flushPlain(i);
        out.push({
          type: 'bold',
          children: parseInline(text.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        plainStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Strikethrough (`~~...~~`).
    if (ch === '~' && text[i + 1] === '~') {
      const close = findMatchingDelimiter(text, i + 2, '~~', false);
      if (close > i + 2) {
        flushPlain(i);
        out.push({
          type: 'strike',
          children: parseInline(text.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        plainStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Italic (`*...*` or `_..._`).
    if (
      (ch === '*' && text[i + 1] !== '*') ||
      (ch === '_' && text[i + 1] !== '_' && !isWordChar(text[i - 1]))
    ) {
      const close = findMatchingDelimiter(text, i + 1, ch, ch === '_');
      if (close > i + 1) {
        flushPlain(i);
        out.push({
          type: 'italic',
          children: parseInline(text.slice(i + 1, close), depth + 1),
        });
        i = close + 1;
        plainStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  flushPlain(text.length);
  return out;
}

const LIST_LINE_PATTERN = /^([ \t]*)([-*+]|(\d+)\.)[ \t]+(.*)$/;
const HEADING_PATTERN = /^(#{1,6})[ \t]+(.+)$/;
const FENCE_OPEN_PATTERN = /^[ \t]*(`{3,}|~{3,})([^\s`~]*)[ \t]*$/;

function computeListDepth(indent: string): number {
  let spaces = 0;
  for (let i = 0; i < indent.length; i += 1) {
    spaces += indent[i] === '\t' ? 2 : 1;
  }
  return Math.min(Math.floor(spaces / 2), MAX_LIST_DEPTH);
}

/**
 * Parses chat message text into safe structured blocks without HTML parsing.
 * - Unclosed marks and unsupported constructs stay as plain text.
 * - Bridged external chat messages (`externalChat: true`) decode character
 *   references and stay literal plain text with checked bare links only.
 * - Very long inputs are bounded so parsing remains fast and linear.
 */
export function parseChatMarkdown(
  rawContent: string,
  options?: { readonly externalChat?: boolean }
): ChatMarkdownBlock[] {
  const normalized = rawContent.replace(/\r\n?/g, '\n');
  if (normalized.length === 0) return [];

  if (options?.externalChat) {
    const decoded = decodeChatCharacterReferences(normalized);
    return [{ type: 'paragraph', children: parsePlainWithAutolinks(decoded) }];
  }

  const bounded =
    normalized.length > MAX_PARSE_LENGTH
      ? normalized.slice(0, MAX_PARSE_LENGTH)
      : normalized;
  const remainder =
    normalized.length > MAX_PARSE_LENGTH
      ? normalized.slice(MAX_PARSE_LENGTH)
      : '';

  const lines = bounded.split('\n');
  const blocks: ChatMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length && blocks.length < MAX_BLOCKS) {
    const line = lines[i] ?? '';

    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    // Fenced code block (must have a closing fence; unclosed stays plain text).
    const fenceMatch = FENCE_OPEN_PATTERN.exec(line);
    if (fenceMatch) {
      const markerChar = fenceMatch[1]?.[0] ?? '`';
      const markerLen = fenceMatch[1]?.length ?? 3;
      const language = fenceMatch[2]?.trim() || null;
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        const candidate = (lines[j] ?? '').trim();
        if (
          candidate.length >= markerLen &&
          candidate.split('').every((c) => c === markerChar)
        ) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        blocks.push({
          type: 'codeBlock',
          language,
          code: lines.slice(i + 1, closeIdx).join('\n'),
        });
        i = closeIdx + 1;
        continue;
      }
      // Unclosed fence: treat opening line as plain text.
      blocks.push({
        type: 'paragraph',
        children: parsePlainWithAutolinks(line),
      });
      i += 1;
      continue;
    }

    // Heading (`# `..`###### `).
    const headingMatch = HEADING_PATTERN.exec(line);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1]?.length ?? 1,
        children: parseInline(headingMatch[2] ?? '', 0),
      });
      i += 1;
      continue;
    }

    // Blockquote (`> ...`).
    if (/^[ \t]*>[ \t]?/.test(line)) {
      const quoteLines: ChatMarkdownInline[][] = [];
      while (i < lines.length && /^[ \t]*>[ \t]?/.test(lines[i] ?? '')) {
        const stripped = (lines[i] ?? '').replace(/^[ \t]*>[ \t]?/, '');
        quoteLines.push(parseInline(stripped, 0));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Lists (unordered / ordered, with nested indentation).
    if (LIST_LINE_PATTERN.test(line)) {
      const items: ChatMarkdownListItem[] = [];
      while (i < lines.length) {
        const listMatch = LIST_LINE_PATTERN.exec(lines[i] ?? '');
        if (!listMatch) break;
        const indent = listMatch[1] ?? '';
        const rawMarker = listMatch[2] ?? '-';
        const ordered = listMatch[3] !== undefined;
        const body = listMatch[4] ?? '';
        items.push({
          depth: computeListDepth(indent),
          ordered,
          marker: ordered ? rawMarker : '\u2022',
          children: parseInline(body, 0),
        });
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph (consecutive non-block lines joined with soft line breaks).
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (
        next.trim().length === 0 ||
        FENCE_OPEN_PATTERN.test(next) ||
        HEADING_PATTERN.test(next) ||
        /^[ \t]*>[ \t]?/.test(next) ||
        LIST_LINE_PATTERN.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInline(paraLines.join('\n'), 0),
    });
  }

  // Remaining lines beyond MAX_BLOCKS or MAX_PARSE_LENGTH stay literal plain text.
  const overflowLines = i < lines.length ? lines.slice(i).join('\n') : '';
  const tail = [overflowLines, remainder]
    .filter((s) => s.length > 0)
    .join('\n');
  if (tail.length > 0) {
    blocks.push({
      type: 'paragraph',
      children: [{ type: 'text', text: tail }],
    });
  }

  return blocks;
}
