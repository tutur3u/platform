import { type Block, readBlock } from './block';
import { BLOCK, blank, indent, type Moment, readList, RULE } from './moments';
import { chartTable, type ChartTable } from './table';
interface Base { raw: string }
export type Part = Base & (
  | { type: 'text' }
  | { type: 'dates'; key: string; items: Moment[] }
  | { type: 'numbers'; key: string; table: ChartTable }
  | { type: 'block'; key: string; block: Block }
);

/** Text beyond this is shown as it is written. A field holds at most 20,000 characters. */
const MAX_TEXT = 100_000;
/** More blocks than this in one text are shown as text. */
const MAX_BLOCKS = 100;
const DEFINITION = /^ {0,3}\[[^\]^][^\]\n]{0,200}\]:\s*\S/;
const FOOTNOTE = /^ {0,3}\[\^[^\]\n]{1,100}\]:/m;
const FOOTNOTE_LINE = /^ {0,3}\[\^[^\]]{1,100}\]:\s*\S/;
/** How raw HTML starts, and the words that end it. */
const RAW_HTML: [RegExp, string[]][] = [[/^ {0,3}<!--/, ['-->']], [/^ {0,3}<(?:pre|script|style|textarea)(?:[\s>]|$)/i, ['</pre>', '</script>', '</style>', '</textarea>']]];

/** A short name for a heading, so that a choice stays with its part when other parts change. */
function shortName(text: string) {
  let hash = 5381;
  for (let at = 0; at < text.length; at++) hash = (hash * 33 ^ text.charCodeAt(at)) >>> 0;
  return hash.toString(36);
}

/** Skips an item of another list with everything indented under it. */
function skipItem(lines: string[], from: number, content: number) {
  let at = from + 1;
  while (at < lines.length && (blank(lines[at]!) || indent(lines[at]!) >= content)) at++;
  return at;
}

/**
 * Splits a text into what can also be drawn and everything between. The parts joined are exactly
 * the text: this only reads. Anything unusual stays text.
 */
export function readParts(text: string): Part[] {
  const whole: Part[] = [{ type: 'text', raw: text }];
  if (text.length > MAX_TEXT) return whole;
  // A footnote is numbered across the text, so such a text is only taken apart where a block stands.
  const notes = FOOTNOTE.test(text);
  const lines = text.split(/\r\n|\n|\r/);
  const ends: number[] = [];
  for (const found of text.matchAll(/\r\n|\n|\r|$(?![\s\S])/g)) ends.push(found.index + found[0].length);
  const parts: Part[] = [];
  const seen = new Map<string, number>();
  let heading = '';
  let written = 0;
  let blocks = 0;
  const start = (line: number) => line === 0 ? 0 : ends[line - 1]!;
  const add = (from: number, to: number, make: (raw: string, key: string) => Part, type: string) => {
    if (start(from) > written) parts.push({ type: 'text', raw: text.slice(written, start(from)) });
    const name = `${type}.${shortName(heading)}`;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    parts.push(make(text.slice(start(from), start(to)), `${name}.${count}`));
    written = start(to);
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const raw = RAW_HTML.find(([open]) => open.test(line));
    const title = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (fence && !(fence[1]!.startsWith('`') && fence[2]!.includes('`'))) {
      const close = new RegExp(`^ {0,3}${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`);
      const from = at;
      do at++; while (at < lines.length && !close.test(lines[at]!));
      at++;
      const block = at <= lines.length && blocks < MAX_BLOCKS ? readBlock(lines.slice(from, at).join('\n')) : null;
      if (block) { blocks++; add(from, at, (part, key) => ({ type: 'block', raw: part, key, block }), block.kind); }
    } else if (/^ {0,3}\$\$\s*$/.test(line)) {
      do at++; while (at < lines.length && !/\$\$\s*$/.test(lines[at]!));
      at++;
    } else if (raw) {
      while (at < lines.length && !raw[1].some((end) => lines[at]!.toLowerCase().includes(end))) at++;
      at++;
    } else if (/^ {0,3}<[a-z!/?]/i.test(line)) {
      while (at < lines.length && !blank(lines[at]!)) at++;
    } else if (title) {
      heading = title[1]!;
      at++;
    } else if (indent(line) < 4 && line.includes('|') && at + 1 < lines.length) {
      let to = at + 2;
      while (to < lines.length && !blank(lines[to]!) && !BLOCK.test(lines[to]!) && !/^ {0,3}[-*+]\s/.test(lines[to]!)) to++;
      const table = notes ? null : chartTable(lines.slice(at, to));
      if (table === null) at++;
      else {
        if (table) add(at, to, (part, key) => ({ type: 'numbers', raw: part, key, table }), 'numbers');
        at = to;
      }
    } else if (/^ {0,3}[-*+][ \t]+\S/.test(line) && !RULE.test(line)) {
      const { to, items, dated } = readList(lines, at);
      if (!notes && dated >= 2 && dated * 2 >= items.length) add(at, to, (part, key) => ({ type: 'dates', raw: part, key, items }), 'dates');
      at = Math.max(to, at + 1);
    } else {
      const number = /^( {0,3}\d{1,9}[.)])([ \t]+)\S/.exec(line);
      at = number ? skipItem(lines, at, number[1]!.length + (number[2]!.length > 4 ? 1 : number[2]!.length)) : at + 1;
    }
  }
  if (!parts.length) return whole;
  if (written < text.length) parts.push({ type: 'text', raw: text.slice(written) });
  return parts;
}

/** Link targets and footnotes are often listed at the end, so every part that may use one gets them all. */
export function linkTargets(text: string) {
  const found = text.split(/\r\n|\n|\r/).filter((line) => DEFINITION.test(line) || FOOTNOTE_LINE.test(line)).slice(0, 200);
  return (part: string) => found.length && part.includes('[') ? `${part}\n\n${found.join('\n')}` : part;
}
