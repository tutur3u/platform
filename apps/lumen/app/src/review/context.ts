import type { Store } from '../db/store';
import { termSet } from '../mind/terms';
import type { Source } from './records';

/** Neighbours looked at per record, and how much of the text decides them. */
const NEAR = 8;
const TERM_CHARS = 2_000;
/** A word in more records than this says little about any two of them. */
const COMMON = 150;

/**
 * Finds which records are worth reading together, from words they share and, when the
 * workspace has embeddings, from their meaning. This only fills a request. What belongs
 * together is the model's decision, and most records shown side by side are unrelated.
 */
export class Neighbours {
  private readonly terms = new Map<string, Set<string>>();
  private readonly holders = new Map<string, string[]>();

  constructor(records: Iterable<Source>, private readonly meaning: (id: string, limit: number) => string[] = () => []) {
    for (const record of records) {
      const terms = termSet(`${record.title}\n${record.text.slice(0, TERM_CHARS)}`);
      this.terms.set(record.id, terms);
      for (const term of terms) {
        const list = this.holders.get(term);
        if (list) list.push(record.id);
        else this.holders.set(term, [record.id]);
      }
    }
  }

  of(id: string): string[] {
    const scores = new Map<string, number>();
    for (const term of this.terms.get(id) ?? []) {
      const held = this.holders.get(term)!;
      if (held.length < 2 || held.length > COMMON) continue;
      const weight = Math.log(1 + this.terms.size / held.length);
      for (const other of held) if (other !== id) scores.set(other, (scores.get(other) ?? 0) + weight);
    }
    const words = [...scores].map(([other, score]) => ({ other, score: score / Math.sqrt(this.terms.get(other)!.size) }))
      .sort((a, b) => b.score - a.score || (a.other < b.other ? -1 : 1)).slice(0, NEAR).map(({ other }) => other);
    const meaning = this.meaning(id, NEAR).filter((other) => this.terms.has(other));
    // Take turns, so neither view of the records hides the other.
    return [...new Set(Array.from({ length: NEAR }, (_, n) => [meaning[n], words[n]]).flat().filter((other) => other !== undefined))].slice(0, NEAR);
  }
}

/** The last ones of each workspace. They hold words of records, so erasing one empties this at once. */
export const neighbours = new WeakMap<Store['db'], { version: string; found: Neighbours }>();

export interface Batch {
  /** Read now. */
  fresh: Source[];
  /** Read before, shown shorter so new records can be connected to them. */
  known: Source[];
}

export const SIZE = { fresh: 500, known: 240, overhead: 60 } as const;
const cost = (record: Source, max: number) => Math.min(record.text.length, max) + Math.min(record.title.length, 160) + SIZE.overhead;

/** How much one request holds. Local models read less at a time. */
export const ROOM = { local: { records: 40, chars: 24_000 }, cloud: { records: 80, chars: 60_000 } } as const;
export type Room = { records: number; chars: number };

/** Neighbours read before that always come with a new record. More join while there is room. */
const KEPT = 3;

/**
 * Fills one request with waiting records, each followed by its neighbours. A record only counts
 * as read together with its closest known neighbours. A neighbour that is still waiting may stay
 * behind, because its own turn brings this record back as a known one.
 */
export function fill(waiting: readonly string[], records: Map<string, Source>, near: Neighbours, room: Room): Batch {
  const open = new Set(waiting);
  const fresh = new Map<string, Source>();
  const known = new Map<string, Source>();
  const later: string[] = [];
  let used = 0;
  const queue = [...waiting];
  const next: string[] = [];
  for (let at = 0; fresh.size < room.records;) {
    const id = next.shift() ?? queue[at++];
    if (!id) break;
    const record = records.get(id);
    if (!record || fresh.has(id)) continue;
    const around = near.of(id);
    const before = around.filter((other) => records.has(other) && !open.has(other));
    const needed = before.slice(0, KEPT).filter((other) => !known.has(other)).map((other) => records.get(other)!);
    const size = cost(record, SIZE.fresh) + needed.reduce((sum, other) => sum + cost(other, SIZE.known), 0);
    if (fresh.size && used + size > room.chars) break;
    used += size;
    fresh.set(id, record);
    for (const other of needed) known.set(other.id, other);
    later.push(...before.slice(KEPT));
    next.push(...around.filter((other) => open.has(other)));
  }
  for (const id of later) {
    const record = records.get(id)!;
    if (known.has(id) || known.size >= room.records) continue;
    used += cost(record, SIZE.known);
    if (used > room.chars) break;
    known.set(id, record);
  }
  return { fresh: [...fresh.values()], known: [...known.values()] };
}

/** Instructions, earlier decisions and labels, which every request repeats. */
const REPEATED = 6_000;

/** About how many requests reading these takes, and how much text they send. */
export function estimate(waiting: Iterable<Source>, room: Room) {
  let count = 0;
  let chars = 0;
  for (const record of waiting) { count += 1; chars += cost(record, SIZE.fresh); }
  // Known neighbours take about a quarter of the room once there are any.
  const requests = count && Math.max(1, Math.ceil(Math.max(count / room.records, chars / room.chars) / 0.75 - 0.33));
  return { requests, chars: Math.round(chars / 0.75) + requests * REPEATED };
}
