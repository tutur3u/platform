import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import { fold } from '../domain/words';
import { keyOf } from './cells';
import { type Corpus, readCorpus } from './corpus';
import { changes, common, disagreeing, farAway, gaps, leftOpen, nameable, rhythms } from './finders';
import { comparing } from './matches';
import { planned } from './plans';
import { dayLines, lookAround, otherTimes, shared, unanswered } from './prose';
import { Pace, type Steps } from './steps';
import type { Finding, FindingKind } from './types';

/** How many findings go on, and how many of one kind, so that one large table does not fill the list. */
const MOST = { all: 24, kind: 5, family: 3 } as const;
/** Only a reader can tell whether two times disagree, so few of these go on. */
const TIMES = 2;

export const findingKey = ({ kind, records, who, what, values }: Finding) =>
  createHash('sha256').update(JSON.stringify([kind, [...records].sort(), who, what, values])).digest('hex').slice(0, 24);

/**
 * What a finding is about, whatever its numbers are. Names are kept as hashes with their number of words.
 * Without `who` or `what` that part is not known any more, because no record that is left holds it.
 */
export interface Subject { kind: FindingKind; who?: string[]; what?: string; records: string[] }
const sign = (words: readonly string[]) => words.length ? `${words.length}:${createHash('sha256').update(words.join(' ')).digest('hex').slice(0, 16)}` : '';
const wordy = (words: readonly string[]) => words.filter((word) => !/^\p{N}+$/u.test(word));
export const subjectOf = ({ kind, who, what = '', records }: Finding): Subject => ({
  kind, who: [...new Set(who.map((name) => sign(fold(name))).filter(Boolean))].slice(0, 20), what: sign(wordy(fold(what))), records,
});
/** Whether two are about the same: with the same names for the most part or, where nobody is named, in the same records. */
export function sameSubject(a: Subject, b: Subject) {
  if (a.kind !== b.kind || (a.what !== undefined && b.what !== undefined && a.what !== b.what)) return false;
  const [one, two] = a.who && b.who && (a.who.length || b.who.length) ? [a.who, b.who] : [a.records, b.records];
  const both = one.filter((name) => two.includes(name)).length;
  return both > 0 && both * 2 >= Math.min(one.length, two.length);
}

/** How many words are looked through for what may stay. What was not found by then is forgotten. */
const LOOKED = 100_000;
/**
 * What may stay of these subjects once a record is erased: only hashes of words that stand in one of their own records that is
 * left. Each is looked up, because a finding can name a file that is not among its records. `textOf` gives nothing for an erased one.
 */
export function leftOf(subjects: readonly Subject[], textOf: (id: string) => string | undefined): (subject: Subject) => Subject | null {
  const wanted = new Set(subjects.flatMap(({ who = [], what = '' }) => [...who, what]).filter(Boolean));
  const lengths = [...new Set([...wanted].map((hash) => Number.parseInt(hash, 10)))];
  let looked = 0;
  const read = new Map<string, ReadonlySet<string> | null>();
  /** Which of the hashes one record holds, or null when it is gone. */
  const holds = (id: string) => {
    const known = read.get(id);
    if (known !== undefined) return known;
    const [text, found, seen] = [textOf(id), new Set<string>(), new Set<string>()];
    const words = text === undefined ? [] : fold(text).slice(0, Math.max(0, LOOKED - looked));
    looked += words.length;
    // The numbers in the name of what was counted are left out of its hash.
    for (const row of [words, wordy(words)]) for (const length of lengths) for (let at = 0; at + length <= row.length; at += 1) {
      const part = row.slice(at, at + length);
      const joined = part.join(' ');
      if (seen.has(joined)) continue;
      seen.add(joined);
      const hash = sign(part);
      if (wanted.has(hash)) found.add(hash);
    }
    const result = text === undefined ? null : found;
    read.set(id, result);
    return result;
  };
  return ({ kind, who, what, records }) => {
    const left = records.filter((id) => holds(id));
    if (!left.length) return null;
    const stands = (hash: string) => left.some((id) => holds(id)!.has(hash));
    const names = who?.filter(stands);
    return { kind, records: left, ...((names?.length || who?.length === 0) && { who: names }), ...(what !== undefined && (!what || stands(what)) && { what }) };
  };
}

/** The strongest findings of several kinds, about different records. */
interface Limits { all: number; kind: number; family: number }
export function pickFindings(found: readonly Finding[], most: Limits = MOST): Finding[] {
  const kinds = new Map<FindingKind, number>();
  const seen = new Map<string, number>();
  const picked: Finding[] = [];
  const keys = new Map<Finding, string>();
  const keyFor = (finding: Finding) => keys.get(finding) ?? keys.set(finding, findingKey(finding)).get(finding)!;
  for (const finding of [...found].sort((a, b) => b.score - a.score || (keyFor(a) < keyFor(b) ? -1 : 1))) {
    const same = [...finding.records].sort().join();
    if ((kinds.get(finding.kind) ?? 0) >= (finding.kind === 'times' ? Math.min(TIMES, most.kind) : most.kind) || (seen.get(same) ?? 0) >= most.family) continue;
    if (picked.some((other) => other.kind === finding.kind && ((other.who.join() === finding.who.join() && (finding.who.length > 0 || other.what === finding.what)) || (finding.kind === 'rhythm' && other.values.weekdays === finding.values.weekdays && finding.who.filter((name) => other.who.includes(name)).length * 2 >= finding.who.length)))) continue;
    kinds.set(finding.kind, (kinds.get(finding.kind) ?? 0) + 1);
    seen.set(same, (seen.get(same) ?? 0) + 1);
    picked.push(finding);
    if (picked.length === most.all) break;
  }
  return picked;
}

/** The records that may be read are given by `readCorpus`. Findings on one of the `newest` go before equal ones. */
export async function findAll(store: Store, today: string, options: { newest?: ReadonlySet<string>; signal?: AbortSignal; most?: Limits; longest?: number } = {}): Promise<{ found: Finding[]; corpus: Corpus }> {
  const pace = new Pace(options.signal, options.longest);
  return pace.run(finding(store, today, options));
}

function* finding(store: Store, today: string, { newest, most }: { newest?: ReadonlySet<string>; most?: Limits }): Steps<{ found: Finding[]; corpus: Corpus }> {
  const corpus = yield* readCorpus(store);
  const all: Finding[] = [];
  for (const family of corpus.families) all.push(...yield* rhythms(family), ...yield* changes(family), ...yield* farAway(family), ...yield* gaps(family), ...yield* leftOpen(family, today));
  all.push(...yield* disagreeing(corpus), ...yield* comparing(corpus), ...yield* shared(corpus), ...yield* unanswered(corpus));
  const lines = yield* dayLines(corpus);
  all.push(...yield* otherTimes(corpus, lines));
  // A row that is called like a column, such as a sum in the middle of a table, is no thing of its own.
  const things = all.filter(({ kind, who }) => (kind !== 'outlier' && kind !== 'empty') || !who.every((name) => corpus.labels.has(keyOf(name))));
  // What only several files together show is what nobody sees by opening one.
  const own = things.map((finding) => ({ ...finding, score: finding.score + 1.5 * (Math.min(3, finding.records.length) - 1) + (newest && finding.records.some((id) => newest.has(id)) ? 4 : 0) }));
  const around = yield* lookAround(corpus, lines);
  const found: Finding[] = yield* planned(corpus.datasets ?? [], today);
  yield;
  for (const finding of pickFindings(own, most)) {
    yield;
    const joined = around(finding);
    const reason = finding.kind === 'rhythm' ? yield* common(corpus, finding) : undefined;
    if (!reason || !nameable(reason.value)) { found.push(joined); continue; }
    const from = [...new Set(reason.rows.map(({ doc }) => doc.id))];
    found.push({ ...joined, records: [...new Set([...joined.records, ...from])], near: joined.near.filter((id) => !from.includes(id)), values: { ...joined.values, common: reason.value, commonOf: reason.what },
      quotes: [...joined.quotes, ...reason.rows.slice(0, 1).map((row) => ({ record: row.doc.id, text: row.cells.filter(Boolean).join(' · ').slice(0, 240) }))] });
  }
  return { found, corpus };
}
