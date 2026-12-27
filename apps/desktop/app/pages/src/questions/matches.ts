import { keyOf } from './cells';
import type { Column, Corpus, Family, Row } from './corpus';
import { aboutOf, base, nameable, quotes, unique } from './finders';
import { atOnce, type Steps } from './steps';
import type { Finding } from './types';

const MOST = { rows: 6_000, columns: 160, each: 3 } as const;
interface Side { family: Family; column: Column; rows: Map<string, { row: Row; at: number }> }

/** Columns that name each thing of a table once, such as the number of a bill. */
function* sides({ families, labels }: Corpus): Steps<Side[]> {
  const found: Side[] = [];
  for (const family of families) if (!family.wide && family.rows.length <= MOST.rows) for (const column of family.columns) {
    if ((column.type !== 'code' && column.type !== 'name') || column.distinct < 8 || column.distinct < column.filled * 0.7) continue;
    const rows = new Map<string, { row: Row; at: number }>();
    for (const [at, row] of family.rows.entries()) {
      yield;
      const cell = row.cells[column.at];
      if (cell && nameable(cell) && !labels.has(keyOf(cell)) && !rows.has(keyOf(cell))) rows.set(keyOf(cell), { row, at });
    }
    if (rows.size >= 8) found.push({ family, column, rows });
    if (found.length === MOST.columns) return found;
  }
  return found;
}

/**
 * Two tables about the same things. Where nearly everything of one is in the other too, the few that are missing stand out,
 * and where a value nearly always agrees, the few that differ do.
 */
export const mismatches = (corpus: Corpus) => atOnce(comparing(corpus));
export function* comparing(corpus: Corpus): Steps<Finding[]> {
  const found: Finding[] = [];
  const all = yield* sides(corpus);
  for (const [index, one] of all.entries()) for (const [other, two] of all.entries()) {
    if (one.family === two.family || one.column.type !== two.column.type) continue;
    yield;
    let common = 0;
    for (const key of one.rows.keys()) if (two.rows.has(key)) common += 1;
    if (common < 7) continue;
    const both = [...one.rows].filter(([key]) => two.rows.has(key));
    const lost = [...one.rows].filter(([key]) => !two.rows.has(key));
    // A list of a few files may simply end earlier than the other, and then many are missing.
    if (lost.length && lost.length <= Math.max(1, both.length * 0.12) && !one.family.docs.concat(two.family.docs).some(({ cut }) => cut)) {
      for (const [key, { row }] of lost.slice(0, MOST.each)) {
        const doc = nearest(one, two, key);
        found.push(base([row], { kind: 'missing', score: 5 + Math.log(both.length / lost.length), who: [row.cells[one.column.at]!], records: unique([row.doc.id, doc.id]), values: { one: row.doc.title, two: doc.title, both: both.length, ...aboutOf(one.family, [row], row.cells[one.column.at]!) }, quotes: quotes([row], one.family) }));
      }
    }
    if (index > other) continue;
    for (const first of one.family.columns) for (const second of two.family.columns) {
      if (first.type !== 'number' || second.type !== 'number' || !first.label || !second.label) continue;
      yield;
      const pairs = both.flatMap(([key, { row, at }]) => {
        const other = two.rows.get(key)!;
        const [a, b] = [first.numbers[at], second.numbers[other.at]];
        return a === undefined || b === undefined || !a || !b ? [] : [{ row, other: other.row, a: Math.abs(a), b: Math.abs(b) }];
      });
      const differ = pairs.filter(({ a, b }) => Math.abs(a - b) > Math.max(a, b) * 1e-6);
      if (pairs.length < 7 || !differ.length || differ.length > Math.max(1, pairs.length * 0.12) || new Set(pairs.map(({ a }) => a)).size < 5) continue;
      for (const { row, other } of differ.slice(0, MOST.each)) found.push(base([row, other], { kind: 'conflict', score: 6 + Math.log(pairs.length / differ.length), who: [row.cells[one.column.at]!], what: first.label,
        values: { one: row.cells[first.at]!, two: other.cells[second.at]!, oneFile: row.doc.title, twoFile: other.doc.title, ...aboutOf(one.family, [row], row.cells[one.column.at]!) }, quotes: [...quotes([row], one.family), ...quotes([other], two.family)] }));
    }
  }
  return found;
}

/** The file of the other table in which the thing would stand: the one that holds its neighbours. */
function nearest(one: Side, two: Side, key: string) {
  const keys = [...one.rows.keys()];
  const at = keys.indexOf(key);
  for (let step = 1; step < keys.length; step += 1) for (const other of [keys[at - step], keys[at + step]]) {
    const beside = other === undefined ? undefined : two.rows.get(other);
    if (beside) return beside.row.doc;
  }
  return two.family.docs[0]!;
}
