import { partOf } from './document';
import type { Document, Hit } from './types';

/** How much of the records one question may take. The model's own limit is kept elsewhere; this is what helps an answer. */
export interface EvidenceSize {
  /** Records found by the question. */
  records: number;
  /** Characters of one record. A shorter record goes in whole. */
  each: number;
  /** Records reached over a link from those. */
  linked: number;
  /** Characters that fit beside the reply, in the language that takes the most tokens. */
  chars: number;
}

/** Sizes for the windows local models were tested with, up to twice as much for a model with far more room. */
const TESTED_TOKENS = 32_768;
/** For a provider's model, which names no window because it is far larger than one question needs. */
export const WIDE_TOKENS = 2 * TESTED_TOKENS;
/**
 * What the records may take there in all, the most first. The request holds 40,000 characters. Facts, names and marks around
 * the records take some of it, so the next one is tried when with that much a record or a fact would be left out.
 */
export const SPARE_CHARS = [37_500, 30_000, 23_000, 16_000] as const;

export function evidenceSize(tokens = TESTED_TOKENS): EvidenceSize {
  const more = Math.min(2, Math.max(1, tokens / TESTED_TOKENS));
  const notes = tokens - Math.min(8_192, tokens / 4) - 1_200;
  return { records: Math.round(20 * Math.sqrt(more)), each: Math.round(1_400 * more), linked: 6, chars: Math.max(1_400, Math.min(40_000, Math.round(notes * 2))) };
}

/** A kind of record may hold this share of the places while records of another kind also match. */
const ONE_KIND = 2 / 3;

/** Takes `limit` items in order, passing over a kind that has its share as long as there is another. */
export function mix<T>(ranked: readonly T[], limit: number, kindOf: (item: T) => string): T[] {
  const taken = new Map<string, number>();
  const waiting = [...ranked];
  const chosen: T[] = [];
  while (chosen.length < limit && waiting.length) {
    const most = Math.max(4, Math.ceil((chosen.length + 1) * ONE_KIND));
    const next = Math.max(0, waiting.findIndex((item) => (taken.get(kindOf(item)) ?? 0) < most));
    const [item] = waiting.splice(next, 1);
    taken.set(kindOf(item!), (taken.get(kindOf(item!)) ?? 0) + 1);
    chosen.push(item!);
  }
  return chosen;
}

const isSpace = (text: string, at: number) => /\s/.test(text.charAt(at));

/** The part of a document that is sent: all of a short one, otherwise the passage found with some of what is around it. */
export function passageOf(document: Document, hit: Pick<Hit, 'start' | 'end' | 'path' | 'score'>, each: number, wanted = each / 2): Hit {
  const { id, text } = document;
  if (text.length <= each) return { id, path: [], excerpt: text, start: 0, end: text.length, score: hit.score };
  const size = Math.min(each, Math.max(wanted, hit.end - hit.start));
  const extra = size - (hit.end - hit.start);
  // More of what follows than of what stands before, unless an end of the text is near.
  let start = Math.max(0, hit.start - Math.floor(extra / 3));
  let end = Math.min(text.length, start + size);
  start = Math.max(0, end - size);
  // Words are not halved.
  if (start > 0 && start < hit.start) while (start < hit.start && !isSpace(text, start - 1)) start += 1;
  if (end < text.length && end > hit.end) while (end > hit.end && !isSpace(text, end)) end -= 1;
  while (start < end && isSpace(text, start)) start += 1;
  while (end > start && isSpace(text, end - 1)) end -= 1;
  return { id, path: hit.path, excerpt: partOf(text, start, end), start, end, score: hit.score };
}
