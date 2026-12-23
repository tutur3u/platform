import type { Database } from 'bun:sqlite';
import { localDay, standing } from './dates';
import { disagree, isOrigin } from './follow';
import type { Fact } from './types';
import { type Held, heldIn, type Period } from './when';

const MOST = 12;
const CHARS = 600;
type Row = {
  id: string; field: string | null; beside: string; label: string; value: string; true_from: string | null; true_until: string | null;
  learned_at: number; checked_at: number | null; updated_at: number; state: string; actor: Fact['actor'];
};
const RANK: Record<Held, number> = { held: 0, 'held for part of it': 0, 'held for at least part of it': 0, unknown: 1, 'did not hold': 3 };
const STATE = { ahead: 'not true yet', now: 'true now', over: 'no longer true' } as const;

export const spanOf = ({ from, until }: Period) => `${from ?? 'the beginning'} to ${until ?? 'later'}`;

/**
 * The facts of a record as a model reads them, and how many there are in all. An unknown date is written
 * as unknown, a disagreement nobody settled is named, and a value a person decided against is left out.
 * When the question names a period, code works out what held then, and those facts come first. `origins` says that
 * all of them only tell where an import got the record.
 */
export function askFacts(db: Database, recordId: string, periods: Period[] = [], now = Date.now()) {
  const rows = db.query(`SELECT id, field, beside, label, value, true_from, true_until, learned_at, checked_at, updated_at, state, actor FROM facts
    WHERE record_id = ? AND state IN ('current', 'past') ORDER BY state = 'past', learned_at DESC, rowid DESC`).all(recordId) as Row[];
  const today = localDay(now);
  const current = rows.filter((row) => row.state === 'current');
  const read = rows.map((row) => ({ row, open: row.state === 'current' && current.some((other) => disagree(row, other)), held: periods.map((period) => heldIn(period, {
    from: row.true_from, until: row.true_until, past: row.state === 'past', learned: localDay(row.learned_at), changed: localDay(row.updated_at),
  }, today)) }));
  // Both sides of an open disagreement come before anything that may be cut.
  const rank = ({ held, open, row }: (typeof read)[number]) => Math.min(2, ...held.map((item) => RANK[item])) * 4 + (row.state === 'past' ? 2 : 0) + (open ? 0 : 1);
  read.sort((a, b) => rank(a) - rank(b));
  const facts = read.slice(0, MOST).map(({ row, held, open }) => {
    const stands = standing({ past: row.state === 'past', from: row.true_from, until: row.true_until }, today);
    return {
      fact: row.label, value: row.value.length > CHARS ? `${row.value.slice(0, CHARS)}…` : row.value,
      // Two values that disagree are not both true now, and a model repeats the words when it lists them. The note says it.
      ...(open && stands === 'now' ? {} : { state: STATE[stands] }),
      trueFrom: row.true_from ?? 'unknown', ...(row.state === 'past' ? { trueUntil: row.true_until ?? 'unknown' } : {}),
      learned: localDay(row.learned_at), ...(row.checked_at ? { checked: localDay(row.checked_at) } : {}),
      ...(held.length ? { inPeriod: Object.fromEntries(periods.map((period, at) => [spanOf(period), held[at]!])) } : {}),
      ...(open ? { note: 'another value is also recorded' } : {}),
    };
  });
  return { facts, total: rows.length, origins: rows.length > 0 && rows.every(isOrigin) };
}

export const factsForAsk = (...input: Parameters<typeof askFacts>) => askFacts(...input).facts;
