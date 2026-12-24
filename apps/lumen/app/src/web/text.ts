import { redactStoredText } from '../secrets/redact';

// Every pattern here reads a stranger's text once and never goes back over it, so no page can keep Lumen busy.

/** Signs that show nothing or turn the direction of the text around. A page can hide words for a model in them. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const seen = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').replace(UNSEEN, (sign) => sign === '\n' || sign === '\t' ? sign : '');

/** Links and pictures as their words. The model never needs an address of a page, and so it cannot be told to use one. */
const linkless = (text: string) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
  .replace(/!?\[([^[\]]*)\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)/g, '$1')
  // What is left are links around a picture.
  .replace(/\[([^[\]]*)\]\([^()\n]*\)/g, '$1')
  .replace(/^[ \t]*\[[^\]\n]*\]:.*$/gm, '')
  .replace(/https?:\/\/[^\s<>"')\]]+/gi, '');

/** One line of a stranger's words: a title, or what a search shows of a page. */
export const wordsOnly = (text: string, most: number) => redactStoredText(linkless(seen(text.slice(0, 1_000))).replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, most).trim();

/** What a page says, up to a length, cut between lines or words. Its footnotes must not look like the numbers of records. */
export function pageText(markdown: string, most: number) {
  // Longer than what is kept, as links take room.
  const text = redactStoredText(linkless(seen(markdown.slice(0, 60_000))).replace(/\[(W?\d{1,4})\]/g, '($1)'))
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length <= most) return text;
  const cut = text.slice(0, Math.max(0, most));
  return `${cut.slice(0, Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '), most - 200)).trim()}\n(The page goes on.)`;
}

/** All that a value says, its parts one below the other. As JSON a new line would be two signs that join the words around it. */
export function everyText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(everyText).join('\n');
  if (value && typeof value === 'object') return Object.entries(value).map(([name, inside]) => `${name}\n${everyText(inside)}`).join('\n');
  return value === undefined || value === null ? '' : String(value);
}
