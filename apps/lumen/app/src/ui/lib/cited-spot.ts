import { plainLines } from '../../domain/plain-text';

/** A line longer than this is looked at sentence by sentence. */
const LINE = 200;
/** The most of it that is shown. */
const QUOTE = 280;
/** A number says more about where something stands than a word. */
const NUMBER = 3;
const CITED = /\[(\d{1,3})\]/g;

const sentences = (line: string) => line.split(/(?<=[.!?…])\s+(?=\S)/u);
const wordsOf = (text: string) => new Set(text.normalize('NFC').toLowerCase().match(/\p{N}+(?:[.,:/-]\p{N}+)*|\p{L}{2,}/gu));

/** What an answer says with source `n`: its sentences and table rows with that number, without any numbers of sources. */
export function saidWith(answer: string, n: number): string {
  // A number after the full stop belongs to the sentence before it.
  const text = answer.replace(/([.!?…])((?:\s*\[\d{1,3}\])+)/g, '$2$1');
  return text.split('\n').flatMap((line) => line.trimStart().startsWith('|') ? [line] : sentences(line))
    .filter((part) => [...part.matchAll(CITED)].some(([, number]) => Number(number) === n))
    .map((part) => part.replace(CITED, ' ').replace(/\s+/g, ' ').trim()).join('\n');
}

/**
 * The line or sentence of a source that has most in common with what was said from it, or undefined when nothing stands
 * out. Counted by code from the words and numbers both have: a word that is in few places of the source counts more.
 */
export function spotIn(source: string, said: string): string | undefined {
  const asked = wordsOf(plainLines(said).join('\n'));
  if (!asked.size) return undefined;
  const parts = plainLines(source).flatMap((line) => line.length > LINE ? sentences(line) : [line]).map((text) => ({ text: text.trim(), words: wordsOf(text) })).filter(({ words }) => words.size);
  const places = new Map<string, number>();
  for (const { words } of parts) for (const word of words) if (asked.has(word)) places.set(word, (places.get(word) ?? 0) + 1);
  let best: { text: string; score: number } | undefined;
  for (const { text, words } of parts) {
    const shared = [...words].filter((word) => asked.has(word));
    const numbers = shared.filter((word) => /^\p{N}/u.test(word)).length;
    // One word in common says nothing about a place.
    if (shared.length < 2 && !numbers) continue;
    const score = shared.reduce((sum, word) => sum + Math.log(1 + parts.length / places.get(word)!) * (/^\p{N}/u.test(word) ? NUMBER : 1), 0) / Math.sqrt(8 + words.size);
    if (!best || score > best.score) best = { text, score };
  }
  return best && (best.text.length > QUOTE ? `${best.text.slice(0, QUOTE).replace(/\s+\S*$/, '')}…` : best.text);
}
