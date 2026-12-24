import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { openApp } from '../src/app';
import { csvCell } from '../src/domain/export';
import { type Doc, shape } from '../src/questions/corpus';

interface Stored { id: string; about?: { kind: string }[] }
/** Those about the same names on the same days of the week: by what they were made from, because the words can leave out the days. */
export function rhythmsIn<T extends { id: string }>(app: ReturnType<typeof openApp>, questions: T[]) {
  const { items = [], after = [] } = JSON.parse(app.store.getSetting('mind.questions') || '{}') as { items?: Stored[]; after?: Stored[] };
  const ids = new Set([...items, ...after].filter(({ about }) => about?.some(({ kind }) => kind === 'rhythm')).map(({ id }) => id));
  return questions.filter(({ id }) => ids.has(id));
}

const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 8, 7);
export const iso = (at: number) => new Date(FIRST + at * DAY).toISOString().slice(0, 10);
const weekday = (at: number) => new Date(FIRST + at * DAY).getUTCDay();
/** Working days of eight weeks from Monday, 7 September 2026. */
export const DAYS = Array.from({ length: 56 }, (_, at) => at).filter((at) => weekday(at) % 6 !== 0);

const PEOPLE = ['Mara Quill', 'Ivo Brandt', 'Lena Osei', 'Tam Ruiz', 'Noor Falk', 'Edda Voss', 'Piet Halm', 'Runa Birk', 'Olin Sayre', 'Zita Moor', 'Hugo Lind', 'Asta Rehn'];
const LATE = PEOPLE.slice(0, 4);

/** An invented rowing club. What is hidden: four people come late on Tuesdays and Thursdays and share one ferry, a pump draws more from one day on. */
export function club(): Record<string, string> {
  const csv = (rows: (string | number)[][]) => rows.map((row) => row.map(csvCell).join(',')).join('\n');
  const register = (from: number, to: number) => csv([['Day', 'Rower', 'Mark'], ...DAYS.slice(from, to).flatMap((at) => PEOPLE.map((name, index) =>
    [iso(at), name, (LATE.includes(name) && [2, 4].includes(weekday(at)) && at !== 1) || (at * 7 + index * 5) % 67 === 0 ? 'late' : 'here']))]);
  return {
    'register/Weeks 1 to 4.csv': register(0, 20),
    'register/Weeks 5 to 8.csv': register(20, 40),
    'members/Travel list.csv': csv([['Rower', 'Boat', 'Way'], ...PEOPLE.map((name, index) => [name, ['Heron', 'Otter', 'Swift'][index % 3]!, LATE.includes(name) ? 'North ferry' : index % 2 ? 'Bicycle' : 'Tram 6'])]),
    'house/Pump PX-310.csv': csv([['Day', 'Power', 'Note'], ...DAYS.map((at, index) => [iso(at), index < 24 ? 40 + index % 3 : 71 + index % 3, 'read'])]),
    'house/Repairs.txt': `Repairs\n${iso(DAYS[24]!)}: new valve put on PX-310, the old one leaked.\nThe roof waits until spring.`,
    'letters/Offer from Halden.txt': 'Dear club,\nthe valve for pump PX-310 is VK-8812 and comes with two years of care.\nKind regards',
    'money/Bills.csv': csv([['Bill', 'From', 'Amount', 'Paid on'], ...Array.from({ length: 14 }, (_, at) => [`RC-${String(101 + at + Number(at > 8)).padStart(4, '0')}`, ['Halden', 'Boatworks', 'City water'][at % 3]!, at === 5 ? 9_400 : 180 + at * 7 % 11 * 4, at === 11 ? '' : iso(DAYS[at]!)])]),
    'chat/Board.txt': ['Mara: Morning all', 'Ivo: Hello', 'Mara: The ferry has a new timetable', 'Ivo: Noted', 'Lena: Thanks', 'Mara: Boats are washed', 'Ivo: Good', 'Lena: Who keeps the second key of the boat house now?'].join('\n'),
    'chat/Kitchen.md': 'We need cups and a new kettle before the autumn party.',
  };
}

/** Writes the files, connects their folder and reads them. */
export async function readFolder(app: ReturnType<typeof openApp>, home: string, files: Record<string, string>) {
  const root = join(realpathSync(home), 'Club');
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  await app.mind.sources.connect([root]);
  await app.mind.sources.scan(new AbortController().signal, () => {});
}
export const byTitle = (app: ReturnType<typeof openApp>) => new Map((app.db.query("SELECT id, json_extract(data, '$.title') AS title FROM records WHERE collection_id = 'mind-library'").all() as { id: string; title: string }[]).map(({ id, title }) => [title, id]));

/** One table of one file. */
export function familyOf(title: string, head: string[], rows: string[][]) {
  const doc: Doc = { id: title, title, place: title, text: '', lines: [], cut: false, order: null, file: true, tabled: new Set() };
  return shape(title, { head, rows: rows.map((cells) => ({ doc, cells, line: cells.join('\t') })), wide: false, calendar: new Set() });
}

/** What a model that reads in the background says to each kind of work. Only questions are made up by the test. */
export const answerTo = (body: Record<string, any>, questions: (prompt: string) => object) => {
  const [system, prompt] = [String(body.messages[0].content), String(body.messages.at(-1).content)];
  if (isAsking(body)) return questions(prompt);
  return system.includes('suggestions') ? { suggestions: [] } : { summary: 'A club.', points: [], questions: [], steps: [] };
};
export const isAsking = (body: Record<string, any>) => String(body.messages[0].content).includes('You suggest questions');
/** A pass nobody asked for, some time after the one before. */
export async function pass(app: ReturnType<typeof openApp>) {
  Object.assign(app.mind, { aiAfter: 0 });
  await app.mind.run();
}
