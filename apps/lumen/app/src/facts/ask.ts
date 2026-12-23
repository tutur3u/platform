import type { Database } from 'bun:sqlite';
import type { Locale } from '../generate/types';
import { localDay, standing } from './dates';
import { disagree, isOrigin } from './follow';
import type { Fact } from './types';
import { type Held, heldIn, type Period } from './when';

const MOST = 12;
const CHARS = 600;
/** The most values of one fact that nobody decided between. */
const VALUES = 6;
type Row = {
  id: string; field: string | null; beside: string; label: string; value: string; true_from: string | null; true_until: string | null;
  learned_at: number; checked_at: number | null; updated_at: number; state: string; actor: Fact['actor'];
};
const RANK: Record<Held, number> = { held: 0, 'held for part of it': 0, 'held for at least part of it': 0, unknown: 1, 'did not hold': 3 };
/** A model repeats these words in its answer, so they are in the language of the question. */
export const FACT_WORDS = {
  en: { ahead: 'not true yet', now: 'true now', over: 'no longer true', open: 'not settled', unknown: 'unknown' },
  vi: { ahead: 'chưa tới ngày áp dụng', now: 'hiện đang đúng', over: 'không còn đúng', open: 'chưa rõ giá trị nào đúng', unknown: 'không rõ' },
} as const;

/** Whether a fact is told as one that holds now, also when nobody decided between it and another one. */
export const holdsNow = (state: string) => Object.values(FACT_WORDS).some(({ now, open }) => state === now || state === open);

/** One fact as a model reads it. */
export interface AskFact { fact: string; value: string; state: string; trueFrom?: string; trueUntil?: string; learned: string; checked?: string; inPeriod?: Record<string, Held> }

export const spanOf = ({ from, until }: Period) => `${from ?? 'the beginning'} to ${until ?? 'later'}`;

/**
 * The facts of a record as a model reads them, and how many there are in all. An unknown date is written
 * as unknown, a disagreement nobody settled is named, and a value a person decided against is left out.
 * When the question names a period, code works out what held then, and those facts come first. `groups` has what belongs
 * together, and `total` counts those. `origins` says that
 * all of them only tell where an import got the record.
 */
export function askFacts(db: Database, recordId: string, periods: Period[] = [], now = Date.now(), language: Locale = 'en') {
  const words = FACT_WORDS[language];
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
  const told = ({ row, held, open }: (typeof read)[number], fact: string): AskFact => {
    const stands = standing({ past: row.state === 'past', from: row.true_from, until: row.true_until }, today);
    return {
      fact, value: row.value.length > CHARS ? `${row.value.slice(0, CHARS)}…` : row.value,
      // Two values that disagree are not both true now, and a model repeats the words when it lists them, "unknown" too.
      state: !open ? words[stands] : stands === 'now' ? words.open : `${words.open}, ${words[stands]}`,
      ...(open && !row.true_from ? {} : { trueFrom: row.true_from ?? words.unknown }), ...(row.state === 'past' ? { trueUntil: row.true_until ?? words.unknown } : {}),
      learned: localDay(row.learned_at), ...(row.checked_at ? { checked: localDay(row.checked_at) } : {}),
      ...(held.length ? { inPeriod: Object.fromEntries(periods.map((period, at) => [spanOf(period), held[at]!])) } : {}),
    };
  };
  // Values nobody decided between go together, so none is shown without the others. Each stays a fact of its own with its
  // state: from a list of values a small model copies wrong numbers, and without a word for the state it picks one.
  const seen = new Set<string>();
  const items = read.flatMap((item) => {
    if (seen.has(item.row.id)) return [];
    if (!item.open) return [[item]];
    const together = [item];
    seen.add(item.row.id);
    // The list grows while it is read, so every value that disagrees with one of them comes along.
    for (const { row } of together) for (const other of read) {
      if (!other.open || seen.has(other.row.id) || !disagree(row, other.row)) continue;
      seen.add(other.row.id);
      together.push(other);
    }
    return [together];
  });
  const groups = items.slice(0, MOST).map((item) => item.slice(0, VALUES).map((one) => told(one, item[0]!.row.label)));
  // Values that were cut count as one more fact that is not shown.
  const cut = items.slice(0, MOST).filter((item) => item.length > VALUES).length;
  return { groups, facts: groups.flat(), total: items.length + cut, origins: rows.length > 0 && rows.every(isOrigin) };
}

export const factsForAsk = (...input: Parameters<typeof askFacts>) => askFacts(...input).facts;
