import { plainWords } from '../../../domain/plain-text';

/** The web app's editor writes HTML. Only its own tags count, so that "a < b" stays what somebody typed. */
const TAG =
  /<\/?(?:p|h[1-6]|ul|ol|li|strong|b|em|i|u|s|br|hr|a|img|blockquote|code|pre|span|mark)(?:\s[^>]*)?\/?>/i;
export const isFormatted = (text: string) => TAG.test(text);
const withoutSigns = (html: string) =>
  html
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
const withoutTags = (html: string) =>
  withoutSigns(html.replace(/<\/?[a-z][^>]*>/gi, ' '));

/** One paragraph with nothing in it but words and line breaks. */
const ONLY_WORDS = /^<p>([^<>]*(?:<br ?\/?>[^<>]*)*)<\/p>$/;
/**
 * How a typed text is kept. One with a tag in it, such as "What does <br> do?",
 * becomes a paragraph that shows the tag, here and on the web. So it is never
 * taken for a text that was formatted on the web.
 */
export function toWords(typed: string): string {
  // The web app takes more for HTML than its editor writes: any tag's start with a ">" somewhere behind it.
  const start = typed.search(/<\/?[a-z]/i);
  if (start < 0 || typed.lastIndexOf('>') < start) return typed;
  const safe = typed
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br />');
  return `<p>${safe}</p>`;
}
/** The typed text again, sign by sign. Null for a text with formatting that a field can't show. */
export function typedIn(words: string): string | null {
  const inside = ONLY_WORDS.exec(words)?.[1];
  if (inside !== undefined)
    return withoutSigns(inside.replace(/<br ?\/?>/g, '\n'));
  return isFormatted(words) ? null : words;
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
/** One line, as in a list. Signs that mean themselves stay, as in snake_case, 2 * 3 or "1. Name". */
export const plain = (text: string) =>
  oneLine(
    isFormatted(text)
      ? withoutTags(text)
      : plainWords(text.replace(/^\s*(?:#{1,6}|>)\s+/gm, ''))
  );

export interface Line {
  kind: 'heading' | 'item' | 'text';
  text: string;
}
/** A formatted text as lines. It never becomes HTML in the page, whatever a file holds. */
export function linesOf(text: string): Line[] {
  const typed = typedIn(text);
  // Typed with a tag in it: every sign means itself, as on the web.
  if (typed !== null && typed !== text)
    return typed
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => ({ kind: 'text', text: oneLine(line) }));
  const formatted = isFormatted(text);
  const rows = formatted
    ? text
        .replace(/<h[1-6][^>]*>/gi, '\n# ')
        .replace(/<li[^>]*>/gi, '\n- ')
        .replace(
          /<(?:br|hr)\s*\/?>|<\/(?:p|h[1-6]|li|blockquote|pre|ul|ol)>/gi,
          '\n'
        )
        .split('\n')
    : text.split('\n');
  return rows.flatMap((row): Line[] => {
    const sign = /^\s*(#{1,6}|[-*+])\s+/.exec(row);
    const rest = row.slice(sign?.[0].length ?? 0);
    const said = formatted ? oneLine(withoutTags(rest)) : plain(rest);
    if (!said) return [];
    return [
      {
        kind: !sign ? 'text' : sign[1]!.startsWith('#') ? 'heading' : 'item',
        text: said,
      },
    ];
  });
}
