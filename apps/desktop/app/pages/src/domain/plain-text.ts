import { isBlockKind } from './entry-blocks';

/** A line of dashes under the head of a table. */
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const LIVE = new Set(['records', 'number', 'upcoming']);
const FENCE = /^\s*(?:`{3,}|~{3,})\s*([a-z]*)(.*)$/;
/** What stands at the start of a line: quotes, a heading, a list item and its box, or a footnote. */
const START = /^(?:\s*>)*\s*(?:(?:#{1,6}|[-*+](?:\s+\[[ xX]\])?|\d{1,9}[.)])(?:\s+|$)|\[\^[^\]\s]+\]:\s*)?/;

/** Signs are looked for within this many characters, so the work grows with the text and not with its square. */
const PIECE = 1_000;

/** The words of one line without Markdown signs. Signs that mean themselves, such as in 3 * 4 or snake_case, stay. */
export function plainWords(text: string): string {
  if (text.length > PIECE) return pieces(text).map(pieceWords).join('').trim();
  return pieceWords(text).trim();
}

/** A long line in parts, cut after a space where there is one. */
function pieces(text: string) {
  const parts: string[] = [];
  for (let at = 0; at < text.length;) {
    const space = text.lastIndexOf(' ', at + PIECE - 1) + 1;
    const end = at + PIECE >= text.length ? text.length : space > at + PIECE / 2 ? space : at + PIECE;
    parts.push(text.slice(at, end));
    at = end;
  }
  return parts;
}

/** A line with a space for each hidden comment in it. */
export function withoutComments(line: string) {
  let kept = '', at = 0;
  for (;;) {
    const from = line.indexOf('<!--', at), to = from < 0 ? -1 : line.indexOf('-->', from + 4);
    if (to < 0) return kept + line.slice(at);
    kept += `${line.slice(at, from)} `;
    at = to + 3;
  }
}

function pieceWords(text: string) {
  const kept: string[] = [];
  const keep = (words: string) => `\uE000${kept.push(words) - 1}\uE001`;
  const bare = text.replace(/[\uE000\uE001]/g, '')
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _sign: string, words: string) => keep(words.trim()))
    .replace(/\\([\\`*_{}[\]()#+.!|~>$-])/g, (_, sign: string) => keep(sign))
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g, (_, title: string, shown?: string) => shown || title)
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/\[\^[^\]\s]+\]/g, '').replace(/\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1')
    .replace(/<(https?:\/\/[^\s<>]+)>/gi, '$1')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[a-z-]+(?:=(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/gi, ' ');
  return bare.split('\n').map(withoutComments).join('\n')
    .replace(/\*\*(?=\S)|(?<=\S)\*\*|~~/g, '').replace(/(?<![\p{L}\p{N}])__(?=\S)|(?<=\S)__(?![\p{L}\p{N}])/gu, '')
    .replace(/(?<![\p{L}\p{N}*])\*(?=\S)([^*\n]*?\S)\*(?!\*)/gu, '$1')
    .replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, '$1')
    .replace(/\uE000(\d+)\uE001/g, (_, at: string) => kept[Number(at)] ?? '');
}

export interface PlainOptions {
  /** Leaves out the names of parts when there is other text. */
  noHeadings?: boolean;
  /** Words a day that starts a list item. */
  day?: (value: string) => string;
}

/** The lines of a Markdown text as they are read, without signs. Empty lines and table rules are left out. */
export function plainLines(text: string, { noHeadings, day }: PlainOptions = {}) {
  const lines = text.split(/\r\n|\n|\r/).map((line) => line.replace(/[^\S\n]{9,}/g, '        '));
  const found: { words: string; heading: boolean }[] = [];
  let code = false;
  /** The blocks around a line, whose words are read like any others. */
  const blocks: string[] = [];
  lines.forEach((line, at) => {
    const fence = FENCE.exec(line);
    if (fence && !code && isBlockKind(fence[1]!)) {
      const title = plainWords(fence[2]!.replace(/\{[^{}]*\}\s*$/, ''));
      if (title) found.push({ words: title, heading: true });
      blocks.push(fence[1]!);
      return;
    }
    if (fence && !code && blocks.length && !fence[1] && !fence[2]) { blocks.pop(); return; }
    if (fence) { code = !code; return; }
    if (blocks.at(-1) === 'file') { const name = /^name:\s*(.+)$/.exec(line)?.[1]; if (name) found.push({ words: name.trim(), heading: false }); return; }
    // A live block reads its records when it is shown, so here it is only its title.
    if (LIVE.has(blocks.at(-1) ?? '')) return;
    if (code) { if (line.trim()) found.push({ words: line.trim(), heading: false }); return; }
    if (!line.trim() || /^\s*(?:[-*_]\s*){3,}$/.test(line) || /^\s*=+\s*$/.test(line)) return;
    if (RULE.test(line) && (line.includes('|') || lines[at - 1]?.trim())) return;
    // An address that a link further up names is not part of the text.
    if (/^\s{0,3}\[[^\]^][^\]]*\]:\s*\S+/.test(line)) return;
    const start = START.exec(line)![0];
    let rest = line.slice(start.length);
    if (day && /[-*+.)]\s+$/.test(start)) rest = rest.replace(/^((?:\*\*|__|\*|_)?)(\d{4}-\d{2}-\d{2})(?![\w-])/, (_, sign: string, value: string) => sign + day(value));
    const row = /^\s*\|/.test(rest) || (rest.includes('|') && (RULE.test(lines[at + 1] ?? '') || RULE.test(lines[at - 1] ?? '')));
    const words = row
      ? rest.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(plainWords).filter(Boolean).join(' · ')
      : plainWords(rest);
    if (words) found.push({ words, heading: /#/.test(start) });
  });
  const body = noHeadings && found.some((item) => !item.heading) ? found.filter((item) => !item.heading) : found;
  return body.map((item) => item.words);
}

/** A Markdown text as one line of words. This is how a text is shown wherever there is no room to render it. */
export const plainText = (text: string, options?: PlainOptions) => plainLines(text, options).join(' ').replace(/\s+/g, ' ').trim();

/** The start of a text, cut between words. */
export function shorten(text: string, most: number) {
  if (text.length <= most) return text;
  const cut = text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '');
  const space = cut.lastIndexOf(' ');
  return `${(space > most * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The first words of a long text. Only its start is read, so a very long one costs no more. */
export const plainStart = (text: string, most: number, options?: PlainOptions) => shorten(plainText(text.slice(0, most * 8), options), most);
