import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import type { OpenableLinkInfo } from './taskHistoryTypes';

/**
 * Checks whether a URL is a valid absolute `https` address using
 * the shared URL parser and extracts the display host.
 */
export function inspectOpenableLink(
  rawUrl: string | null | undefined
): OpenableLinkInfo | null {
  const parsed = parseHttpUrl(rawUrl);
  if (parsed === null || parsed.scheme !== 'https') return null;
  const host =
    parsed.port !== null ? `${parsed.host}:${parsed.port}` : parsed.host;
  return {
    scheme: 'https',
    host,
    href: parsed.href,
  };
}

export type CommentInlineToken =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'bold'; readonly text: string }
  | { readonly type: 'italic'; readonly text: string }
  | { readonly type: 'strike'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | {
      readonly type: 'link';
      readonly label: string;
      readonly href: string;
      readonly openable: OpenableLinkInfo | null;
    }
  | { readonly type: 'image'; readonly alt: string; readonly src: string }
  | { readonly type: 'html'; readonly raw: string };

export type CommentBlock =
  | {
      readonly type: 'paragraph';
      readonly tokens: readonly CommentInlineToken[];
    }
  | { readonly type: 'heading'; readonly text: string }
  | { readonly type: 'quote'; readonly tokens: readonly CommentInlineToken[] }
  | {
      readonly type: 'listItem';
      readonly marker: string;
      readonly tokens: readonly CommentInlineToken[];
    }
  | { readonly type: 'codeBlock'; readonly text: string }
  | { readonly type: 'unsupportedTable'; readonly rawText: string }
  | { readonly type: 'unsupportedHtml'; readonly rawText: string };

const START = /[![`*~<]/g;
const LABEL_END = /\]/g;
const ADDRESS_END = /[)\s]/g;
const CODE_END = /[`\n]/g;
const STAR_END = /[*\n]/g;
const TILDE_END = /[~\n]/g;
const TAG_END = /[>\n]/g;

/**
 * Where a global pattern matches next, or the text's length without a match. An
 * answer is kept until the reader has passed it, so with starts that only move
 * on, no part of the text is searched twice.
 */
function finder(text: string, pattern: RegExp): (start: number) => number {
  let from = 0;
  let found = -1;
  return (start) => {
    if (start < from || start > found) {
      pattern.lastIndex = start;
      from = start;
      found = pattern.exec(text)?.index ?? text.length;
    }
    return found;
  };
}

interface FoundToken {
  readonly token: CommentInlineToken;
  /** Where the text goes on. */
  readonly end: number;
}

/** Reads the token that starts at a position, or null without one there. */
function tokenReader(text: string): (start: number) => FoundToken | null {
  const labelEnd = finder(text, LABEL_END);
  const addressEnd = finder(text, ADDRESS_END);
  const codeEnd = finder(text, CODE_END);
  const starEnd = finder(text, STAR_END);
  const tildeEnd = finder(text, TILDE_END);
  const tagEnd = finder(text, TAG_END);

  const enclosed = (
    type: 'bold' | 'italic' | 'strike' | 'code',
    mark: string,
    endOf: (start: number) => number,
    start: number
  ): FoundToken | null => {
    if (!text.startsWith(mark, start)) return null;
    const from = start + mark.length;
    const to = endOf(from);
    if (to === from || !text.startsWith(mark, to)) return null;
    return {
      token: { type, text: text.slice(from, to) },
      end: to + mark.length,
    };
  };

  /** `[label](address)`, with its bracket at `start`. */
  const labelled = (start: number) => {
    const close = labelEnd(start + 1);
    if (text[close + 1] !== '(') return null;
    const from = close + 2;
    const to = addressEnd(from);
    if (to === from || text[to] !== ')') return null;
    return {
      label: text.slice(start + 1, close),
      address: text.slice(from, to),
      end: to + 1,
    };
  };

  return (start) => {
    switch (text[start]) {
      case '!': {
        const image = text[start + 1] === '[' ? labelled(start + 1) : null;
        return (
          image && {
            token: {
              type: 'image',
              alt: image.label.trim(),
              src: image.address,
            },
            end: image.end,
          }
        );
      }
      case '[': {
        const link = labelled(start);
        if (!link || link.label === '') return null;
        return {
          token: {
            type: 'link',
            label: link.label,
            href: link.address,
            openable: inspectOpenableLink(link.address),
          },
          end: link.end,
        };
      }
      case '`':
        return enclosed('code', '`', codeEnd, start);
      case '*':
        return (
          enclosed('bold', '**', starEnd, start) ??
          enclosed('italic', '*', starEnd, start)
        );
      case '~':
        return enclosed('strike', '~~', tildeEnd, start);
      case '<': {
        const name = start + (text[start + 1] === '/' ? 2 : 1);
        if (!/^[a-zA-Z]$/.test(text[name] ?? '')) return null;
        const to = tagEnd(name + 1);
        if (text[to] !== '>') return null;
        return {
          token: { type: 'html', raw: text.slice(start, to + 1) },
          end: to + 1,
        };
      }
      default:
        return null;
    }
  };
}

/** Goes through the text once, from left to right. */
export function parseCommentInline(
  text: string
): readonly CommentInlineToken[] {
  const tokens: CommentInlineToken[] = [];
  const nextStart = finder(text, START);
  const tokenAt = tokenReader(text);
  let done = 0;
  let at = nextStart(0);
  while (at < text.length) {
    const found = tokenAt(at);
    if (found) {
      if (at > done) {
        tokens.push({ type: 'text', text: text.slice(done, at) });
      }
      tokens.push(found.token);
      done = found.end;
    }
    at = nextStart(found?.end ?? at + 1);
  }
  if (done < text.length) {
    tokens.push({ type: 'text', text: text.slice(done) });
  }
  return tokens;
}

/** The text after a marker and at least one space, or null without it. */
function textAfter(line: string, marker: RegExp) {
  const mark = marker.exec(line)?.[0];
  if (mark === undefined) return null;
  const rest = line.slice(mark.length);
  const text = rest.trimStart();
  if (text.length === rest.length || /[\r\u2028\u2029]/.test(text)) return null;
  return { mark, text };
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed) && trimmed.includes('-');
}

function isHtmlBlockLine(line: string): boolean {
  const trimmed = line.trim();
  return /^<(?:table|iframe|video|audio|embed|object|script|style|details|div|svg)\b/i.test(
    trimmed
  );
}

/**
 * Parses a Markdown comment into safe native blocks. Remote images, HTML
 * blocks, and Markdown tables are preserved and named rather than dropped or
 * rendered as untrusted HTML.
 */
export function parseCommentBlocks(body: string): readonly CommentBlock[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const blocks: CommentBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'codeBlock', text: codeLines.join('\n') });
      continue;
    }

    const nextLine = lines[i + 1] ?? '';
    if (trimmed.includes('|') && isTableSeparatorLine(nextLine)) {
      const tableLines: string[] = [line, nextLine];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').trim().includes('|')) {
        tableLines.push(lines[i] ?? '');
        i += 1;
      }
      blocks.push({ type: 'unsupportedTable', rawText: tableLines.join('\n') });
      continue;
    }

    if (isHtmlBlockLine(line)) {
      const htmlLines: string[] = [line];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim().length > 0) {
        htmlLines.push(lines[i] ?? '');
        i += 1;
      }
      blocks.push({ type: 'unsupportedHtml', rawText: htmlLines.join('\n') });
      continue;
    }

    const heading = textAfter(trimmed, /^#{1,6}/);
    if (heading) {
      blocks.push({ type: 'heading', text: heading.text });
      i += 1;
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      blocks.push({
        type: 'quote',
        tokens: parseCommentInline(quoteMatch[1] ?? ''),
      });
      i += 1;
      continue;
    }

    const bullet = textAfter(trimmed, /^[-*+]/);
    if (bullet) {
      blocks.push({
        type: 'listItem',
        marker: '•',
        tokens: parseCommentInline(bullet.text),
      });
      i += 1;
      continue;
    }

    const ordered = textAfter(trimmed, /^\d+\./);
    if (ordered) {
      blocks.push({
        type: 'listItem',
        marker: ordered.mark,
        tokens: parseCommentInline(ordered.text),
      });
      i += 1;
      continue;
    }

    blocks.push({ type: 'paragraph', tokens: parseCommentInline(line) });
    i += 1;
  }

  return blocks;
}

export function formatImagePlaceholder(alt: string, locale: Locale): string {
  const m = getMessages(locale);
  const trimmed = alt.trim();
  if (trimmed.length > 0) {
    return formatMessage(
      m.taskCollabUnsupportedImageAlt,
      { alt: trimmed },
      locale
    );
  }
  return m.taskCollabUnsupportedImage;
}

/**
 * Produces a concise single-line preview of a comment for delete confirmations
 * and timeline entries, naming images and unsupported blocks instead of dropping them.
 */
export function summarizeCommentExcerpt(
  body: string,
  locale: Locale,
  maxLength = 120
): string {
  const m = getMessages(locale);
  const blocks = parseCommentBlocks(body);
  const parts: string[] = [];

  const tokensToText = (tokens: readonly CommentInlineToken[]): string =>
    tokens
      .map((token) => {
        switch (token.type) {
          case 'text':
          case 'bold':
          case 'italic':
          case 'strike':
          case 'code':
            return token.text;
          case 'link':
            return token.openable
              ? `${token.label} (${token.openable.host})`
              : `${token.label} (${m.taskCollabUnsupportedLink})`;
          case 'image':
            return `[${formatImagePlaceholder(token.alt, locale)}]`;
          case 'html':
            return `[${m.taskCollabUnsupportedHtml}]`;
        }
      })
      .join('');

  for (const block of blocks) {
    switch (block.type) {
      case 'paragraph':
      case 'quote':
        parts.push(tokensToText(block.tokens));
        break;
      case 'heading':
        parts.push(block.text);
        break;
      case 'listItem':
        parts.push(`${block.marker} ${tokensToText(block.tokens)}`);
        break;
      case 'codeBlock':
        parts.push(block.text.replace(/\s+/g, ' ').trim());
        break;
      case 'unsupportedTable':
        parts.push(`[${m.taskCollabUnsupportedTable}]`);
        break;
      case 'unsupportedHtml':
        parts.push(`[${m.taskCollabUnsupportedHtml}]`);
        break;
    }
  }

  const combined = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (combined.length === 0) {
    return m.taskCollabEmptyCommentContent;
  }
  if (combined.length <= maxLength) {
    return combined;
  }
  return `${combined.slice(0, maxLength - 1).trimEnd()}…`;
}
