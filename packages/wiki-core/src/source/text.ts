/**
 * Text helpers for Markdown-source wiki pages: slugs, search folding,
 * plain-text extraction and excerpts. Vietnamese diacritics fold to ASCII so
 * "Hướng dẫn" and "huong dan" match the same slug and search terms.
 */

import {
  parseCodeFence,
  replaceInlineLinks,
  replaceWikiLinks,
  stripBlockMarker,
  stripHtmlTags,
  trimEndChar,
} from './scan.js';

const combiningMarks = /[̀-ͯ]/g;

/** Lowercases and strips diacritics, mapping đ/Đ to d. */
export function foldWikiText(value: string): string {
  return value
    .normalize('NFD')
    .replace(combiningMarks, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

/** Turns a title into one canonical path segment (kebab case, ASCII). */
export function slugifyWikiSegment(value: string, fallback = 'page'): string {
  // Runs of anything but [a-z0-9] become one `-`, none at either end.
  const folded = foldWikiText(value);
  let slug = '';
  let gap = false;
  for (const char of folded) {
    if ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9')) {
      if (gap && slug) slug += '-';
      slug += char;
      gap = false;
    } else gap = true;
  }
  return trimEndChar(slug.slice(0, 100), '-') || fallback;
}

/** Returns `base`, or `base-2`, `base-3`... when `taken` already holds it. */
export function uniqueWikiSegment(
  base: string,
  taken: ReadonlySet<string>
): string {
  if (!taken.has(base)) return base;
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${base.slice(0, 95)}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('No free wiki slug');
}

export function wikiCodeFence(line: string, open: string | null) {
  const fence = parseCodeFence(line.trimEnd());
  if (!fence) return open;
  const { marker, info } = fence;
  if (open) return marker.startsWith(open) && !info.trim() ? null : open;
  if (marker.startsWith('`') && info.includes('`')) return null;
  return marker;
}

/**
 * Strips Markdown syntax to searchable plain text. Code fence contents stay
 * (people search for commands), but fence markers, link targets, emphasis
 * markers and HTML tags go.
 */
export function markdownToPlainText(markdown: string): string {
  const lines: string[] = [];
  const source = markdown.replace(
    /^---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/,
    ''
  );
  let open: string | null = null;
  for (const raw of source.split('\n')) {
    const next = wikiCodeFence(raw, open);
    if (next !== open) {
      open = next;
      continue;
    }
    const linked = replaceInlineLinks(
      replaceWikiLinks(
        replaceInlineLinks(stripHtmlTags(raw, ' '), true),
        (target, label) => label ?? target
      ),
      false
    );
    lines.push(
      stripBlockMarker(linked)
        .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, '')
        .replace(/[*_~`|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return lines.filter(Boolean).join('\n');
}

/** First ~`max` characters of prose, cut at a word boundary. */
export function wikiExcerpt(markdown: string, max = 280): string {
  const text = markdownToPlainText(markdown).replace(/\n+/g, ' ').trim();
  if (max <= 0) return '';
  if (text.length <= max) return text;
  const cut = text
    .slice(0, Math.max(0, max - 1))
    .replace(/[\uD800-\uDBFF]$/, '');
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Search columns stored on each page; both are folded for VI/EN matching. */
export function wikiSearchColumns(title: string, markdown: string) {
  return {
    search_title: foldWikiText(title),
    search_body: foldWikiText(markdownToPlainText(markdown)).slice(0, 200_000),
  };
}

/** Folds a user query the same way the stored search columns are folded. */
export function foldWikiQuery(query: string): string {
  return foldWikiText(query).replace(/\s+/g, ' ').trim().slice(0, 200);
}
