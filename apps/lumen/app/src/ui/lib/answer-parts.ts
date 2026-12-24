/** One bubble of an answer: its text, and where that begins in the whole answer. */
export interface AnswerPart { start: number; text: string }

/** An answer never takes more bubbles than this. */
const MOST = 5;
/** What a bubble holds at least before the next one begins: a short answer first, then more and more in one. */
const LEAST = [40, 160, 320, 640];

const HEADING = /^#{1,6}\s+\S/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const RULE = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s*\S/;
/** What may still become a definition: "[a", "[a]:". */
const DEFINING = /^ {0,3}\[[^\]]*(?:\]:?\s*)?$/;
/** The first letter of a sentence, also in bold, in quotes or as code. */
const SENTENCE = /^(?:[\p{L}\p{N}"“”'‘(«*_~[]|`[^`]|\p{Extended_Pictographic})/u;
/** A bar this early in a line may belong to the head of a table. After that the line is a sentence, whatever still comes. */
const HEAD = 24;
/** Says what comes next: a line in bold alone, or one that ends with a colon. */
const LEADS = /^(?:\*\*[^*]+\*\*|__[^_]+__)[.:]?$|[:：](?:\*\*|__)?$/;
/** As far as it is written, this may still become a list, a heading, a table or a line across. */
const UNSURE = /^\s*(?:[-*+_|>~`$<#=]+|\d{1,9}[.)]?)\s*$/;
const HTML = /<(\/?)(?:details|table|div|ul|ol|pre)\b/gi;

/**
 * Where a long answer is cut into several bubbles, each about one thought or section. It only looks at what is there
 * already, so a cut stays where it is while the answer is still being written. What is stored stays one text.
 * A heading keeps what stands under it, and lists, tables, code and quotes stay with the words before them.
 */
export function answerParts(text: string, writing = false): AnswerPart[] {
  const cuts: { start: number; end: number }[] = [];
  const definitions: string[] = [];
  let begin = 0;
  let fence = '';
  let math = false;
  let html = 0;
  /** The last line with words in it, and whether an empty one came after it. */
  let before = '';
  let gap = true;
  let items = 0;
  let section = false;
  let end = text.length;
  let at = 0;
  for (const line of text.split('\n')) {
    const start = at;
    at += line.length + 1;
    const words = line.trim();
    const open = FENCE.exec(line)?.[1];
    if (fence) {
      if (open && open[0] === fence[0] && open.length >= fence.length && words === open) fence = '';
      before = line; gap = false;
      continue;
    }
    if (math) {
      if (words.endsWith('$$')) math = false;
      before = line; gap = false;
      continue;
    }
    if (!words) { gap = true; continue; }
    const last = at > text.length;
    const heading = HEADING.test(line);
    const first = !text.slice(begin, start).trim();
    if (first) section = heading;
    // What may still turn out to be something else waits for its next letter.
    if (writing && last && gap && !first && UNSURE.test(line)) { end = start; break; }
    const starts = heading || (!section && gap && !RULE.test(line) && !ITEM.test(line) && !DEFINITION.test(line) && SENTENCE.test(line) && !line.slice(0, HEAD).includes('|'));
    const whole = html > 0 || HEADING.test(before) || LEADS.test(before.trim()) || (!heading && items === 1);
    if (starts && !first && !whole && cuts.length < MOST - 1 && text.slice(begin, start).trim().length >= LEAST[cuts.length]!) {
      // A bubble that is there stays: the line waits until it is certain that it begins one.
      if (writing && last && !heading && (line.length < HEAD || DEFINING.test(line))) { end = start; break; }
      cuts.push({ start: begin, end: start });
      begin = start;
      section = heading;
    }
    if (ITEM.test(line)) items += 1;
    else if (gap && !/^\s/.test(line)) items = 0;
    if (DEFINITION.test(line)) definitions.push(line);
    if (open) fence = open;
    else if (words.startsWith('$$') && !(words.length > 3 && words.endsWith('$$'))) math = true;
    for (const [, closing] of line.matchAll(HTML)) html = Math.max(0, html + (closing ? -1 : 1));
    before = line;
    gap = false;
  }
  cuts.push({ start: begin, end });
  const parts = cuts.map(({ start, end: until }) => {
    const piece = text.slice(start, until);
    const lead = /^(?:[ \t]*\n)*/.exec(piece)![0].length;
    return { start: start + lead, text: piece.slice(lead).trimEnd() };
  });
  if (parts.length === 1) return [{ start: 0, text: end === text.length ? text : text.slice(0, end) }];
  // A line across between two of them has nothing left to part. A definition of a link holds in all of them.
  return parts.map(({ start, text: own }) => {
    const plain = own.replace(/\n[ \t]*\n[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/, '');
    const missing = definitions.filter((line) => !own.includes(line));
    return { start, text: missing.length ? `${plain}\n\n${missing.join('\n')}` : plain };
  });
}
