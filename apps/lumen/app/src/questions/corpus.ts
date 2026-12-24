import { withoutNoteLines } from '../data/picture-words';
import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { plainText } from '../domain/plain-text';
import { IS_CUT } from '../mind/read-share';
import { LIBRARY, SAID } from '../mind/types';
import { cellMinute, cellMoment, codesIn, type DayOrder, dayVotes, keyOf, momentsIn, namesIn, numberText, orderOf, readNumbers } from './cells';
import type { Dataset } from './plans';
import { atOnce, grouped, mapped, type Steps } from './steps';
import { cut, type FoundTable, tablesIn } from './tables';

const MOST = { records: 6_000, chars: 6_000_000, /** Of one record, and of one line. */ text: 200_000, line: 8_000, rows: 60_000, cell: 80, looks: 1_500_000 } as const;

/** One record as the finders read it. */
export interface Doc {
  id: string; title: string;
  /** Where it stands: the folder of a file, or its dataset. */
  place: string;
  text: string; lines: string[];
  cut: boolean; order: DayOrder; year?: number;
  /** A file. Other records are rows of their dataset. */
  file: boolean;
  /** Line numbers that belong to a table. */
  tabled: Set<string>;
  /** When it was changed last. */
  at?: number;
}
export type ColumnType = 'day' | 'time' | 'number' | 'code' | 'name' | 'text';
export interface Row { doc: Doc; cells: string[]; line: string; day?: string; minute?: number; /** The last one of its table, which often adds up the others. */ last?: true }
export interface Column { at: number; label: string; type: ColumnType; numbers: (number | undefined)[]; distinct: number; filled: number; /** Its values say something about a row, such as a status or a label, and name nothing. */ mark?: true }
/** Tables with the same columns, put together: one file for each week is one table about many weeks. */
export interface Family { key: string; head: string[]; rows: Row[]; columns: Column[]; docs: Doc[]; /** Days that have a column of their own. */ wide: boolean; calendar: string[] }
export interface Token { text: string; docs: Map<string, string>; code: boolean }
export interface Corpus { docs: Map<string, Doc>; families: Family[]; tokens: Map<string, Token>; /** The names of all columns. */ labels: ReadonlySet<string>; /** Values that mark rows. */ marks: ReadonlySet<string>; /** Those that are no files, with their fields. */ datasets?: Dataset[] }

const shown = (field: Field) => field.type !== 'relation';
/** One that is damaged is left out, so that it does not cost all others their questions. */
export function dataOf(text: string): RecordData | null {
  try {
    const data = JSON.parse(text) as RecordData | null;
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

/** Reads the records the finders may look at. What people said about themselves and examples are left out. */
export function* readCorpus(store: Store): Steps<Corpus> {
  const collections = new Map(store.listCollections().filter(({ id }) => !SAID.includes(id)).map((item) => [item.id, item]));
  const stored = (store.db.query(`SELECT id, collection_id AS collection FROM records WHERE deleted = 0 AND synthetic = 0 ORDER BY updated_at DESC, id LIMIT ?`)
    .all(MOST.records) as { id: string; collection: string }[]).filter(({ collection }) => collections.has(collection));
  // Read one by one, so that a large project is never in memory twice and one deleted meanwhile is not read any more.
  const one = store.db.query('SELECT data, updated_at AS at FROM records WHERE id = ? AND deleted = 0');
  const long = new Set((store.db.query(`SELECT record_id AS id FROM mind_files WHERE ${IS_CUT} AND record_id IS NOT NULL`).all() as { id: string }[]).map(({ id }) => id));
  const docs = new Map<string, Doc>();
  const tables: { doc: Doc; table: FoundTable }[] = [];
  const datasets = new Map<string, { doc: Doc; data: RecordData }[]>();
  let chars = 0;
  const read: { doc: Doc; data: RecordData; collection: string }[] = [];
  for (const row of stored) {
    if (chars > MOST.chars) break;
    yield;
    const { fields } = collections.get(row.collection)!;
    const own = one.get(row.id) as { data: string; at: number } | null;
    const data = dataOf(own?.data ?? '');
    if (!data) continue;
    const file = row.collection === LIBRARY;
    const title = String(data[fields[0]!.key] ?? '').slice(0, MOST.line);
    // What Lumen wrote above the words of a picture says nothing about them.
    const whole = file ? withoutNoteLines(String(data.text ?? '')) : fields.slice(1).filter(shown).map(({ key }) => plainText(String(data[key] ?? '').slice(0, MOST.text))).filter(Boolean).join('\n');
    const text = whole.slice(0, MOST.text);
    chars += text.length;
    const path = file ? String(data.path ?? '') : '';
    const lines = text.split('\n').map((line) => line.slice(0, MOST.line));
    const doc: Doc = { id: row.id, title, place: file ? path.replace(/[^/]*$/, '') || LIBRARY : row.collection, text, lines, cut: long.has(row.id) || whole.length > text.length, order: orderOf(yield* mapped(lines, dayVotes)), file, tabled: new Set(), at: own!.at };
    docs.set(doc.id, doc);
    read.push({ doc, data, collection: row.collection });
  }
  // Files of one person mostly write days in one way, so those that say it speak for the ones that do not.
  const votes = read.map(({ doc }) => doc.order);
  const [day, month] = [votes.filter((vote) => vote === 'day').length, votes.filter((vote) => vote === 'month').length];
  const usual: DayOrder = day > month * 3 ? 'day' : month > day * 3 ? 'month' : null;
  for (const { doc, data, collection } of read) {
    doc.order ??= usual;
    const years = new Set<string>();
    for (const line of [doc.title, ...doc.lines]) { yield; for (const { day: named } of momentsIn(line, doc.order)) years.add(named.slice(0, 4)); }
    if (years.size === 1) doc.year = Number([...years][0]);
    if (!doc.file) { (datasets.get(collection) ?? datasets.set(collection, []).get(collection)!).push({ doc, data }); continue; }
    for (const table of yield* tablesIn(doc.lines, doc.order, doc.year)) {
      tables.push({ doc, table });
      for (const { line } of table.rows) doc.tabled.add(line);
    }
  }
  yield;
  const labels = new Set(tables.flatMap(({ table }) => table.head).filter(Boolean).map(keyOf));
  // A second table under the first one starts with the names of its columns. They are no row of the first.
  const heads = (cells: readonly string[]) => { const own = cells.filter(Boolean); return own.length > 1 && own.filter((cell) => labels.has(keyOf(cell))).length > own.length * 0.6; };
  const families = new Map<string, Raw>();
  const open = (key: string, head: string[], wide = false) => families.get(key) ?? families.set(key, { head, rows: [], wide, calendar: new Set() }).get(key)!;
  let count = 0;
  for (const { doc, table } of tables) {
    if ((count += table.rows.length) > MOST.rows) break;
    yield;
    if (!table.days) {
      const { rows } = open(table.head.map(keyOf).join('|'), table.head);
      const isHead = yield* mapped(table.rows, ({ cells }) => heads(cells));
      for (const [at, { cells, line }] of table.rows.entries()) if (!isHead[at]) rows.push({ doc, cells, line, ...((at === table.rows.length - 1 || isHead[at + 1]) && { last: true as const }) });
      continue;
    }
    // One column for each day: every cell becomes a row of its own, with its day.
    const names = table.head.flatMap((label, at) => label && !table.days![at] ? [at] : []).slice(0, 4);
    const family = open(`days|${names.map((at) => keyOf(table.head[at]!)).join('|')}`, [...names.map((at) => table.head[at]!), '', ''], true);
    for (const day of table.days) if (day) family.calendar.add(day);
    for (const { cells, line } of table.rows) for (const [at, day] of table.days.entries()) {
      yield;
      if (day && cells[at]) family.rows.push({ doc, cells: [...names.map((name) => cells[name] ?? ''), day, cells[at]!], line, day });
    }
  }
  for (const [id, records] of datasets) {
    const { fields } = collections.get(id)!;
    const own = fields.filter(shown);
    const family = open(`dataset|${id}`, own.map(({ label }) => label));
    const { rows } = family;
    // A field to choose from, or to tick, holds a state.
    family.marks = new Set(own.flatMap(({ type }, at) => type === 'choice' || type === 'boolean' ? [at] : []));
    for (const { doc, data } of records) { yield; rows.push({ doc, line: doc.title, cells: own.map(({ key }) => String(data[key] ?? '').slice(0, MOST.line).split('\n')[0]!.slice(0, MOST.cell)) }); }
  }
  const whole: Family[] = [];
  for (const [key, family] of families) if (family.rows.length > 1) whole.push(yield* shaping(key, family));
  const marks = new Set<string>();
  for (const { columns, rows } of whole) for (const { at, mark } of columns) if (mark) for (const { cells } of rows) { yield; if (cells[at]) marks.add(keyOf(cells[at]!)); }
  return { docs, families: whole, tokens: yield* tokensOf([...docs.values()], whole), labels, marks, datasets: [...datasets].map(([id, entries]) => ({ id, name: collections.get(id)!.name, fields: collections.get(id)!.fields, entries })) };
}

const most = <T>(values: readonly T[], test: (value: T) => boolean) => values.filter(test).length >= values.length * 0.7;

interface Raw { head: string[]; rows: Row[]; wide: boolean; calendar: Set<string>; /** Columns known to hold a state. */ marks?: ReadonlySet<number> }
export const shape = (key: string, raw: Raw): Family => atOnce(shaping(key, raw));
function* shaping(key: string, { head, rows, wide, calendar, marks }: Raw, again = false): Steps<Family> {
  const columns: Column[] = [];
  for (const [at, label] of head.entries()) columns.push(yield* columnOf(rows, at, label));
  // A row that adds up the others is no row of its own.
  const sums = new Set<Row>();
  if (!wide) for (const { type, numbers } of columns) {
    if (type !== 'number') continue;
    const known = rows.flatMap((row, at) => numbers[at] === undefined ? [] : [{ row, value: numbers[at]! }]);
    for (const own of (yield* grouped(known, ({ row }) => row.doc)).values()) {
      if (own.length < 4) continue;
      const total = own.reduce((sum, { value }) => sum + value, 0);
      for (const { row, value } of own) if (value !== 0 && Math.abs(total - 2 * value) <= Math.abs(value) * 0.001) sums.add(row);
    }
  }
  if (sums.size && !again) return yield* shaping(key, { head, rows: rows.filter((row) => !sums.has(row)), wide, calendar, marks }, true);
  const [day, time] = [columns.find(({ type }) => type === 'day'), columns.find(({ type }) => type === 'time')];
  for (const row of rows) {
    yield;
    const moment = day && cellMoment(row.cells[day.at] ?? '', row.doc.order, row.doc.year);
    row.day ??= moment?.day ?? (day ? undefined : dayOfName(row.doc));
    const minute = moment?.minute ?? (time && cellMinute(row.cells[time.at] ?? ''));
    if (minute !== undefined) row.minute = minute;
  }
  // Of a table with a column for each day only the cells with something in them are here, which says nothing about its names.
  for (const column of columns) if (marks?.has(column.at) || (!wide && (yield* marksRows(rows, column)))) column.mark = true;
  return { key, head, rows, columns, wide, docs: [...new Set(rows.map(({ doc }) => doc))], calendar: [...new Set([...calendar, ...rows.flatMap((row) => row.day ?? [])])].sort() };
}

/**
 * Whether a column only marks its rows, such as a status, a category or who may read them. What names a row is mostly there once,
 * or once on each day of a table with several rows a day, such as the people of a register. A mark stands on many rows alike.
 */
function* marksRows(rows: readonly Row[], { at, type, distinct, filled }: Column): Steps<boolean> {
  if ((type !== 'name' && type !== 'code' && type !== 'text') || !filled || distinct >= filled * 0.5) return false;
  const days = new Set<string>();
  const once = new Set<string>();
  for (const { cells, day } of rows) {
    yield;
    if (!cells[at] || !day) continue;
    days.add(day);
    once.add(`${day}\n${keyOf(cells[at]!)}`);
  }
  return filled < days.size * 2 || once.size < filled * 0.9;
}

function* columnOf(rows: readonly Row[], at: number, label: string): Steps<Column> {
  const own = rows.map(({ cells }) => cells[at] ?? '');
  const values = own.filter(Boolean);
  const distinct = new Set(yield* mapped(values, keyOf)).size;
  const column = (type: ColumnType, numbers: (number | undefined)[] = []) => ({ at, label, type, numbers, distinct, filled: values.length });
  if (!values.length) return column('text');
  const sample = rows.slice(0, 400).filter(({ cells }) => cells[at]);
  if (most(sample, ({ cells, doc }) => cellMoment(cells[at]!, doc.order, doc.year) !== undefined)) return column('day');
  yield;
  if (most(sample, ({ cells }) => cellMinute(cells[at]!) !== undefined)) return column('time', yield* mapped(own, (cell) => cellMinute(cell)));
  if (most(sample, ({ cells }) => numberText(cells[at]!) !== undefined)) return column('number', readNumbers(yield* mapped(own, (cell) => numberText(cell))));
  if (most(sample, ({ cells }) => { const cell = cells[at]!; return cell.length <= 32 && !/\s/.test(cell) && /\d/.test(cell) && /\p{L}/u.test(cell); })) return column('code');
  return column(values.reduce((sum, cell) => sum + cell.length, 0) / values.length <= 40 ? 'name' : 'text');
}

/** The day a file is about, when its name gives exactly one. */
const names = new WeakMap<Doc, string | undefined>();
export function dayOfName(doc: Doc) {
  if (!names.has(doc)) { const found = momentsIn(doc.title, doc.order ?? 'day', doc.year); names.set(doc, found.length === 1 ? found[0]!.day : undefined); }
  return names.get(doc);
}

/** Codes and names with the records that hold them, and the first line that does. */
function* tokensOf(docs: readonly Doc[], families: readonly Family[]): Steps<Map<string, Token>> {
  const tokens = new Map<string, Token>();
  const add = (text: string, code: boolean, doc: Doc, line: string) => {
    const key = keyOf(text);
    const token = tokens.get(key) ?? tokens.set(key, { text, docs: new Map(), code }).get(key)!;
    if (!token.docs.has(doc.id)) token.docs.set(doc.id, line.trim());
  };
  for (const doc of docs) for (const line of [doc.title, ...doc.lines]) {
    yield;
    for (const code of codesIn(line)) add(code, true, doc, line);
    for (const name of namesIn(line)) add(name, false, doc, line);
  }
  // A cell that names something is a name also where the script has no capitals.
  const cells = new Map<string, string>();
  for (const { columns, rows } of families) for (const { at, type, distinct, mark } of columns) {
    if (type !== 'name' || distinct < 4 || mark) continue;
    for (const { cells: row, doc, line } of rows) {
      yield;
      const cell = row[at];
      if (!cell || cell.length < 4 || cell.length > 40 || !/\s|[^\p{ASCII}]/u.test(cell)) continue;
      add(cell, false, doc, line);
      cells.set(keyOf(cell), cell);
    }
  }
  const words = (text: string) => ` ${text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;
  const sought = [...cells].map(([key, cell]) => ({ key, cell, word: words(key) }));
  if (sought.length * docs.length <= MOST.looks) for (const doc of docs) {
    yield;
    const text = words(keyOf(doc.text));
    for (const { key, cell, word } of sought) {
      yield;
      if (!text.includes(word) || tokens.get(key)!.docs.has(doc.id)) continue;
      add(cell, false, doc, doc.lines.find((line) => keyOf(line).includes(key)) ?? '');
    }
  }
  return tokens;
}

/** A line as a person can read it: a row with the names of its columns, anything else as it is. */
export function rowText({ cells, line }: Pick<Row, 'cells' | 'line'>, head?: readonly string[]) {
  const said = head ? cells.flatMap((cell, at) => cell && head[at] ? [`${head[at]}: ${cell}`] : []).join(', ') : '';
  return (said || (line.includes('\t') ? cut(line, '\t').filter(Boolean).join(' · ') : line)).replace(/\s+/g, ' ').trim().slice(0, 240);
}
