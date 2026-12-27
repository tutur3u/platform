import { plainText } from '../../domain/plain-text';

/** The most steps one comparison takes. Longer texts are compared in larger pieces. */
const STEPS = 1_000_000;

/** Which items of two lists have no partner in the other, in order. Null when there are too many to compare. */
export function unmatched(a: readonly string[], b: readonly string[]): [boolean[], boolean[]] | null {
  const [left, right] = [a.map(() => false), b.map(() => false)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  if (n * m > STEPS) return null;
  const width = m + 1;
  const best = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    best[i * width + j] = a[start + i] === b[start + j] ? best[(i + 1) * width + j + 1]! + 1 : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!);
  }
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) { i++; j++; }
    else if (j >= m || (i < n && best[(i + 1) * width + j]! >= best[i * width + j + 1]!)) left[start + i++] = true;
    else right[start + j++] = true;
  }
  return [left, right];
}

/** Words, and signs on their own, so a changed word does not mark the comma behind it. */
export const wordsOf = (text: string) => text.match(/[\p{L}\p{N}\p{M}]+(?:[.,:/'’-][\p{L}\p{N}\p{M}]+)*|[^\s\p{L}\p{N}\p{M}]/gu) ?? [];

export interface Marks {
  /** For each part, whether it has no equal in the other text. */
  parts: boolean[];
  /** For each word of each part, whether it was added or removed. */
  words: boolean[][];
}

/** What differs between two texts given as parts of words: first the parts, then the words of parts that differ. */
export function markWords(before: readonly string[][], after: readonly string[][]): [Marks, Marks] {
  const joined = (parts: readonly string[][]) => parts.map((words) => words.join(' '));
  const parts = unmatched(joined(before), joined(after)) ?? [before.map(() => true), after.map(() => true)];
  const marks = (side: 0 | 1): Marks => ({ parts: parts[side], words: [before, after][side]!.map((words, at) => words.map(() => parts[side][at]!)) });
  const result: [Marks, Marks] = [marks(0), marks(1)];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    const [from, to] = [i, j];
    while (parts[0][i]) i++;
    while (parts[1][j]) j++;
    if (i > from && j > to) compare(from, i, to, j);
    i++; j++;
  }
  function compare(from: number, until: number, to: number, end: number) {
    const [a, b] = [before.slice(from, until).flat(), after.slice(to, end).flat()];
    const found = unmatched(a, b);
    // Two texts that share only a few words read better as one text for another.
    if (!found || found[0].filter((mark) => !mark).length < Math.min(a.length, b.length) * 0.3) return;
    let at = 0;
    for (let part = from; part < until; part++) result[0].words[part] = before[part]!.map(() => found[0][at++]!);
    at = 0;
    for (let part = to; part < end; part++) result[1].words[part] = after[part]!.map(() => found[1][at++]!);
  }
  return result;
}

/** The parts of a text that can be rendered on their own: they end at an empty line outside code. */
function pieces(text: string) {
  const found: string[] = [];
  let [fence, gap] = ['', false];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const sign = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (found.length && !(gap && !fence && line.trim() && !/^\s/.test(line))) found[found.length - 1] += `\n${line}`;
    else found.push(line);
    if (sign && !fence) fence = sign;
    else if (sign && sign[0] === fence[0] && sign.length >= fence.length && /^\s*[`~]+\s*$/.test(line)) fence = '';
    gap = !line.trim();
  }
  return found;
}

/** Two texts without the same parts at their start and end. */
export function aroundChange(before: string, after: string): [string, string] {
  const [a, b] = [pieces(before), pieces(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start]!.trimEnd() === b[start]!.trimEnd()) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end]!.trimEnd() === b[b.length - 1 - end]!.trimEnd()) end++;
  return [a.slice(start, a.length - end).join('\n'), b.slice(start, b.length - end).join('\n')];
}

/** What a reader sees in a text besides its look: its words, ticked boxes and where its links lead. */
const seen = (text: string) => [plainText(text), ...(text.match(/^\s*[-*+]\s+\[[ xX]\]/gm) ?? []).map((box) => /x/i.test(box)), ...(text.match(/\]\([^)\s]+/g) ?? [])].join('\n');

export interface KindOfChange {
  removed: boolean;
  added: boolean;
  /** Only signs differ, such as those for bold text. */
  lookOnly: boolean;
  /** The words are the same, so what differs may not show: a look, a box or an address. */
  sameWords: boolean;
}

/** How two texts differ for a reader, by line. */
export function kindOfChange(before: string, after: string): KindOfChange {
  const [a, b] = aroundChange(before, after);
  if (seen(a) === seen(b)) return { removed: false, added: false, lookOnly: true, sameWords: true };
  const same = { lookOnly: false, sameWords: plainText(a) === plainText(b) };
  const lines = (text: string) => text.split(/\r\n|\n|\r/).map((line) => line.trim()).filter(Boolean);
  const found = unmatched(lines(a), lines(b));
  const [removed, added] = found ? [found[0].includes(true), found[1].includes(true)] : [Boolean(a.trim()), Boolean(b.trim())];
  // The same lines in another place: both sides are needed to see it.
  return removed || added ? { removed, added, ...same } : { removed: true, added: true, ...same };
}
