import { givenOf } from '../chat/given';
import { dayWord, numbersOf } from '../chat/quotes';
import type { Store, StoredRecord } from '../db/store';
import { periodsIn } from '../facts/when';
import { plainWords } from '../find/match';
import type { EarlierTurn } from './conversation';

/** The longest value of a record that is looked for in an answer as it is. */
const VALUE = 200;
/** Digits of a number inside a longer text that is looked for by itself, such as a phone number in a note. */
const NUMBER = 6;
const MOST = 20_000;

interface Value { text: string; plain: string; title: boolean; /** Its digits, when it is a number. */ number?: string; /** It is only a part of what the record holds. */ part?: boolean }
interface Old { id: string; version: number; made: number; gone: number; values: Value[] }
interface Row { id: string; version: number; made: number; gone: number; fields: string; data: string | null; facts: string }

/** The days a text names in words, such as 3 May, in any year. */
export const daysIn = (text: string, at: number) => periodsIn(text, at, true).flatMap(({ from, until }) => from && from === until ? [dayWord(from)] : []);

/** A value, and the long numbers in it. A day counts however it is written. */
function valuesIn(text: string, title: boolean): Value[] {
  const values: Value[] = [];
  const digits = text.replace(/\D/g, '');
  if (text.length <= VALUE) values.push({ text, plain: plainWords(text), title, ...(/^[\d\s.,+()-]+$/.test(text) && digits.length > 3 ? { number: digits } : {}) });
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) values.push({ text, plain: plainWords(text), title: false, number: dayWord(text) });
  for (const [run] of text.matchAll(/\d+(?:[\s.,-]\d+)*/g)) {
    const number = run.replace(/\D/g, '');
    if (run !== text && number.length >= NUMBER && !/^\d{4}-\d{2}-\d{2}/.test(run)) values.push({ text: run, plain: plainWords(run), title: false, number, part: true });
  }
  return values;
}

/**
 * For answers from before Lumen kept what they were sent: the records that existed then, were deleted or changed since, and
 * of which the answer gives the name or another value, such as a phone number, that is not there any more. One that a
 * record still has in its place does not count. Nobody can tell what else such an answer was written from.
 */
export function oldValues(store: Store, turns: readonly EarlierTurn[]): (turn: EarlierTurn) => { id: string; version: number }[] {
  const old = turns.filter((turn) => !givenOf(turn.activity) && turn.answer);
  if (!old.length) return () => [];
  const from = Math.min(...old.map(({ createdAt }) => createdAt));
  const deleted = store.db.query(`SELECT r.id, 0 AS version, r.created_at AS made, r.updated_at AS gone, c.fields,
      (SELECT data FROM record_versions WHERE record_id = r.id AND deleted = 0 ORDER BY id DESC LIMIT 1) AS data,
      (SELECT json_group_array(value) FROM facts WHERE record_id = r.id) AS facts
    FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.deleted = 1 AND r.updated_at >= ? LIMIT ${MOST}`).all(from) as Row[];
  // Each version that another one took the place of.
  const changed = store.db.query(`SELECT v.record_id AS id, v.id AS version, v.ts AS made, n.ts AS gone, c.fields, v.data, '[]' AS facts
    FROM record_versions n JOIN record_versions v ON v.id = (SELECT max(id) FROM record_versions WHERE record_id = n.record_id AND id < n.id)
    JOIN records r ON r.id = n.record_id JOIN collections c ON c.id = r.collection_id
    WHERE n.ts >= ? AND n.deleted = 0 AND v.deleted = 0 AND v.data != n.data LIMIT ${MOST}`).all(from) as Row[];
  const said = new Set(old.flatMap(({ answer, createdAt }) => [...plainWords(answer).split(' '), ...numbersOf(answer), ...daysIn(answer, createdAt)]));
  const records = [...deleted, ...changed].flatMap(({ id, version, made, gone, fields, data, facts }): Old[] => {
    const record = JSON.parse(data ?? '{}') as StoredRecord['data'];
    const title = (JSON.parse(fields) as { key: string }[])[0]?.key;
    const values = [...Object.entries(record).filter(([, value]) => typeof value === 'string' || typeof value === 'number').flatMap(([key, value]) => valuesIn(String(value), key === title)),
      ...(JSON.parse(facts) as unknown[]).flatMap((value) => valuesIn(String(value), false))]
      .filter(({ plain, number }) => (plain.trim().length > 3 && plain.split(' ').every((word) => said.has(word))) || (number && said.has(number)));
    return values.length ? [{ id, version, made, gone, values }] : [];
  });
  const live = new Map<string, boolean>();
  const same = store.db.query(`SELECT 1 FROM records r JOIN collections c ON c.id = r.collection_id
    WHERE r.deleted = 0 AND c.deleted = 0 AND instr(r.data, ?1) LIMIT 1`);
  const stands = ({ text, plain, title, part }: Value) => {
    const key = `${title} ${part ?? false} ${text}`;
    if (!live.has(key)) live.set(key, title ? store.links.titles(plain.trim(), undefined, 50).some((record) => plainWords(record.title) === plain) : same.get(part ? text : JSON.stringify(text)) !== null);
    return live.get(key)!;
  };
  return (turn) => {
    if (givenOf(turn.activity)) return [];
    const [answer, question] = [turn.answer, turn.question].map((text) => ({ plain: plainWords(text), numbers: new Set([...numbersOf(text), ...daysIn(text, turn.createdAt)]) })) as [Said, Said];
    const has = (text: Said, { plain, number }: Value) => (plain.trim().length > 3 && text.plain.includes(plain)) || (number !== undefined && (text.numbers.has(number) || text.plain.includes(` ${number} `)));
    return records.filter(({ made, gone, values }) => made <= turn.createdAt && gone >= turn.createdAt
      && values.some((value) => has(answer, value) && !has(question, value) && !stands(value))).map(({ id, version }) => ({ id, version }));
  };
}
interface Said { plain: string; numbers: Set<string> }
