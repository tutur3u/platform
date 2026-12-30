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

const INLINE_PATTERN =
  /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*|<\/?[a-zA-Z][^>\n]*>)/g;

export function parseCommentInline(
  text: string
): readonly CommentInlineToken[] {
  const tokens: CommentInlineToken[] = [];
  let cursor = 0;
  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = INLINE_PATTERN.exec(text);

  while (match !== null) {
    if (match.index > cursor) {
      tokens.push({ type: 'text', text: text.slice(cursor, match.index) });
    }
    const full = match[0];
    if (match[2] !== undefined && match[3] !== undefined) {
      tokens.push({
        type: 'image',
        alt: match[2].trim(),
        src: match[3].trim(),
      });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = match[5].trim();
      tokens.push({
        type: 'link',
        label: match[4],
        href,
        openable: inspectOpenableLink(href),
      });
    } else if (match[6] !== undefined) {
      tokens.push({ type: 'code', text: match[6] });
    } else if (match[7] !== undefined) {
      tokens.push({ type: 'bold', text: match[7] });
    } else if (match[8] !== undefined) {
      tokens.push({ type: 'strike', text: match[8] });
    } else if (match[9] !== undefined) {
      tokens.push({ type: 'italic', text: match[9] });
    } else {
      tokens.push({ type: 'html', raw: full });
    }
    cursor = match.index + full.length;
    match = INLINE_PATTERN.exec(text);
  }

  if (cursor < text.length) {
    tokens.push({ type: 'text', text: text.slice(cursor) });
  }
  return tokens;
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

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[1]) {
      blocks.push({ type: 'heading', text: headingMatch[1].trim() });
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

    const bulletMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (bulletMatch?.[1]) {
      blocks.push({
        type: 'listItem',
        marker: '•',
        tokens: parseCommentInline(bulletMatch[1]),
      });
      i += 1;
      continue;
    }

    const orderedMatch = /^(\d+\.)\s+(.+)$/.exec(trimmed);
    if (orderedMatch?.[1] && orderedMatch[2]) {
      blocks.push({
        type: 'listItem',
        marker: orderedMatch[1],
        tokens: parseCommentInline(orderedMatch[2]),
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
