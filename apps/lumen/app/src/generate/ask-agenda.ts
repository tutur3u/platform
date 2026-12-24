import type { LinkedRecord } from '../db/links';
import type { Collection, Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { addDays } from '../domain/repeat-dates';
import { repeatIn } from '../domain/repeat-records';
import type { Period } from '../facts/when';
import { finished, isStatus, RULES } from '../guidance/facts';
import { comingUp } from '../guidance/repeats';
import { openWork, workDays } from '../mind/open-work';
import { LIBRARY, SAID } from '../mind/types';
import type { OrganizationLens } from '../profile/lens';
import { knownChoice } from '../ui/lib/choices';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import { isAsOf } from '../ui/lib/record-values';
import type { AskBudget } from './ask-context';
import { monday } from './ask-now';
import { daysApart } from './ask-order';
import { choiceWords, dayWords } from './in-words';
import type { Locale } from './types';

/** The most lines of each part, the most text in all, and the most records read from one dataset. */
const MOST = { asked: 10, overdue: 4, week: 5, next: 5, later: 4, running: 4, latest: 5, open: 3, chars: 2_600, title: 80, read: 200 } as const;
const HEADINGS = {
  // A small model that had to compare days put the 30th into the week that ends on the 27th. So the list says it.
  overdue: 'Overdue', week: 'Today and the rest of this week', next: `After this week, in the next ${RULES.soon} days`, later: 'After that', running: 'Going on now', latest: 'Latest dated record of each dataset', open: 'Open, without a date',
} as const;
type Part = keyof typeof HEADINGS | 'asked';
/** The days a question about due dates names, as far as Lumen read them. */
export type Due = Pick<Period, 'from' | 'until'>;
const dueWords = ({ from, until }: Due, language: Locale) => !from ? `Due before ${dayWords(addDays(until!, 1), language)}`
  : !until ? `Due on ${dayWords(from, language)} or later` : from === until ? `Due on ${dayWords(from, language)}` : `Due from ${dayWords(from, language)} to ${dayWords(until, language)}`;
interface Item { id: string; title: string; collectionId: string; about: string; rank: number }

const INTRO = 'Found by date, not by the words of the question. If the question is about now, plans or priorities, start with what is overdue and what comes next here. For any other question, leave this list out:';
const ASKED = 'Found by date, by Lumen. The first part is what the question asks for by its due date, and nothing in the other parts belongs to it:';
const relative = { en: new Intl.RelativeTimeFormat('en', { numeric: 'auto' }), vi: new Intl.RelativeTimeFormat('vi', { numeric: 'auto' }) } satisfies Record<Locale, Intl.RelativeTimeFormat>;
/** The day a file was changed. It says how old the text is, never that something happens on that day. */
const fileDay = (collectionId: string, field: Pick<Field, 'key'>) => collectionId === LIBRARY && field.key === 'modified';
const STARTED = new Set(['active', 'in_progress', 'in_review']);

/** The records one question may read. */
export interface AskScope { collections: readonly Pick<Collection, 'id'>[]; ids?: readonly string[] }

/**
 * What is late, close, going on and new, by the dates and states of the records alone. It goes along with every
 * question, so that no list of words has to decide which questions are about time. The model decides that.
 */
function readAgenda(store: Store, scope: AskScope, now: number, language: Locale, lens?: OrganizationLens, due?: Due) {
  const { today, until } = workDays(now);
  const allowed = new Set(scope.collections.map(({ id }) => id));
  // An organization has a state and dates, but it is not work.
  for (const id of SAID) allowed.delete(id);
  const chosen = scope.ids && new Set(scope.ids);
  // Left out while reading, so that the next record that may be read takes its place.
  const out = (id: string) => Boolean(lens?.active && lens.out(store.getRecord(id)));
  const readable = (item: { id: string; collectionId: string }) => allowed.has(item.collectionId) && (!chosen || chosen.has(item.id)) && !out(item.id);
  const collections = store.listCollections().filter(({ id }) => allowed.has(id));
  const say = (day: string) => dayWords(day, language);
  const away = (day: string) => relative[language].format(daysApart(today, day), 'day');
  const on = (day: string) => `${say(day)}, ${away(day)}`;
  const parts: Record<Part, Item[]> = { asked: [], overdue: [], week: [], next: [], later: [], running: [], latest: [], open: [] };

  // A name the person gave. On one line, so that it can't look like a line of this list.
  const stateWords = (value: string) => choiceWords(value, language).replace(/\s+/g, ' ').trim().slice(0, 40);
  const sunday = addDays(monday(today), 6);
  const ahead = (day: string) => day <= sunday ? 'week' : day <= until ? 'next' : 'later';

  // Beside each other, so that a task that has begun is not said to be "to do" like the one above it.
  for (const { id, collectionId, title, date, high, state } of openWork(store).filter(readable)) {
    const item = { id, title, collectionId, about: `due ${on(date)}${high ? ', high priority' : ''}${state ? `, status ${JSON.stringify(stateWords(state))}` : ''}` };
    // What a question asks for by its due date is found here: a small model named the 29th as well for "before the 28th".
    if (due && (!due.from || date >= due.from) && (!due.until || date <= due.until)) parts.asked.push({ ...item, rank: -daysApart('1970-01-01', date) });
    else if (date < today) parts.overdue.push({ ...item, rank: -daysApart(date, today) - (high ? 0 : 100_000) });
    else parts[ahead(date)].push({ ...item, rank: -daysApart(today, date) });
  }
  // Of what is late, the important comes first and then the most recent. Old leftovers are rarely what matters.
  for (const { id, collectionId, title, day } of comingUp(store, today, RULES.soon).filter(readable)) {
    parts[ahead(day)].push({ id, title, collectionId, about: on(day), rank: -daysApart(today, day) });
  }

  const ids = chosen ? JSON.stringify([...chosen]) : null;
  const read = (collection: Collection, where: string, days: string[]) => (store.db.query(`SELECT id, data FROM records
    WHERE collection_id = ?1 AND deleted = 0 AND synthetic = 0 AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2))) AND ${where} LIMIT ${MOST.read}`)
    .all(collection.id, ids, ...days) as { id: string; data: string }[]).filter((row) => !out(row.id)).map((row) => ({ id: row.id, data: JSON.parse(row.data) as RecordData }));
  for (const collection of collections) {
    const { id: collectionId, fields } = collection;
    const due = dueField(fields);
    const dates = fields.filter((field) => field.type === 'date' && field !== due && !isAsOf(field) && !fileDay(collectionId, field));
    const changed = fields.find((field) => fileDay(collectionId, field));
    const sql = (field: Field) => `json_extract(data, '$.${field.key}')`;
    const item = (row: { id: string; data: RecordData }) => ({ id: row.id, collectionId, title: String(row.data[fields[0]!.key] ?? '') });
    if (dates.length) {
      const near = `(${dates.map((field) => `${sql(field)} >= ?3`).join(' OR ')}${dates.length > 1
        ? ` OR (min(${dates.map(sql).join(', ')}) <= ?3 AND max(${dates.map(sql).join(', ')}) >= ?3)` : ''}) ORDER BY ${sql(dates[0]!)}`;
      for (const row of read(collection, near, [today])) {
        // A repeating event keeps the day of its first time. Its next day is above.
        if (finished(fields, row.data) || repeatIn(collectionId, row.data)) continue;
        const days = dates.flatMap((field) => dayOf(row.data[field.key]) === null ? [] : [{ day: String(row.data[field.key]), label: field.label }]).sort((a, b) => a.day < b.day ? -1 : 1);
        const [first, last] = [days[0], days.at(-1)];
        if (!first || !last) continue;
        if (first.day < today && last.day > first.day) parts.running.push({ ...item(row), about: `${say(first.day)} to ${say(last.day)}`, rank: -daysApart(today, last.day) });
        else parts[ahead(first.day)].push({ ...item(row), about: `${on(first.day)}${last.day === first.day ? '' : `, until ${say(last.day)}`}`, rank: -daysApart(today, first.day) });
      }
      // Work with a due date and things with a beginning and an end have their own parts.
      if (due || dates.length > 1) continue;
      const [newest] = read(collection, `${sql(dates[0]!)} < ?3 ORDER BY ${sql(dates[0]!)} DESC`, [today]);
      const day = newest && String(newest.data[dates[0]!.key]);
      if (day && dayOf(day) !== null) parts.latest.push({ ...item(newest), about: `${say(day)}, ${away(day)}`, rank: -daysApart(day, today) });
      continue;
    }
    if (changed) {
      const [newest] = read(collection, `${sql(changed)} <= ?3 ORDER BY ${sql(changed)} DESC`, [today]);
      const day = newest && String(newest.data[changed.key]);
      if (day && dayOf(day) !== null) parts.latest.push({ ...item(newest), about: `file changed ${say(day)}, ${away(day)}`, rank: -daysApart(day, today) });
      continue;
    }
    const state = fields.find((field) => field.type === 'choice' && isStatus(field));
    if (!state) continue;
    for (const row of read(collection, `${due ? `coalesce(${sql(due)}, '') = ''` : '1'} AND ${sql(state)} IS NOT NULL ORDER BY updated_at DESC`, [])) {
      if (finished(fields, row.data)) continue;
      const value = String(row.data[state.key]);
      parts.open.push({ ...item(row), about: stateWords(value), rank: Number(STARTED.has(knownChoice(value) ?? '')) + Number(row.data.priority === 'high') });
    }
  }
  return parts;
}

/**
 * The agenda for one question, inside `most` of whatever `size` counts. `size` is what it takes, and `lines` goes
 * after the records, with the numbers they have in the conversation, so all can be cited.
 */
export function agendaFor(store: Store, scope: AskScope, now: number, { most, size }: AskBudget, language: Locale, lens?: OrganizationLens, due?: Due) {
  const parts = readAgenda(store, scope, now, language, lens, due);
  const names: Part[] = ['asked', ...Object.keys(HEADINGS) as (keyof typeof HEADINGS)[]];
  for (const name of names) parts[name].sort((a, b) => b.rank - a.rank);
  const collections = new Map(store.listCollections().map(({ id, name }) => [id, name]));
  // Only what is late is read in full, so only that has a total. The words are those the instructions trust for totals.
  const counted = (name: Part) => ` (Counted by Lumen: ${parts[name].length})`;
  const heading = (name: Part) => name === 'asked' ? `${dueWords(due!, language)}, not finished${kept.get(name)!.length < parts.asked.length ? counted(name) : ''}:`
    : `${HEADINGS[name]}${name === 'overdue' && parts.overdue.length > MOST.overdue ? counted(name) : ''}:`;
  const kept = new Map<Part, { source: LinkedRecord; text: (above: boolean) => string }[]>(names.map((name) => [name, []]));
  const shown = new Set<string>();
  const intro = parts.asked.length ? ASKED : INTRO;
  let used = size(intro) + 1;
  let chars = intro.length + 1;
  // The parts take turns, so that a small window still holds some of each. What was asked for goes before all of them.
  const turns = Math.max(...names.map((name) => MOST[name]));
  for (const group of [['asked'], names.slice(1)] as Part[][]) for (let turn = 0; turn < turns; turn += 1) {
    for (const name of group) {
      const item = turn < MOST[name] ? parts[name][turn] : undefined;
      const source = item && !shown.has(item.id) ? store.links.describe(item.id) : null;
      if (!item || !source) continue;
      const title = item.title.slice(0, MOST.title);
      const written = (mark: string) => `${JSON.stringify(title)} (${JSON.stringify(collections.get(item.collectionId))})${mark}: ${item.about}`;
      // A record that stands above says there whose it is.
      const text = (above: boolean) => written(!above && lens?.active ? lens.label(store.getRecord(item.id), title) : '');
      const line = `${kept.get(name)!.length ? '' : `${heading(name)}\n`}[200] ${written(lens?.active ? lens.about(store.getRecord(item.id), title) : '')}\n`;
      if (used + size(line) > most || chars + line.length > MOST.chars) continue;
      used += size(line);
      chars += line.length;
      shown.add(item.id);
      kept.get(name)!.push({ source, text });
    }
  }
  return {
    size: shown.size ? used : 0,
    /** Whether it holds what the question asks for by its due date. */
    answers: kept.get('asked')!.length > 0,
    /** Whether something is about to happen or going on, so the records are not all old. */
    current: Boolean((['asked', 'week', 'next', 'later', 'running'] as const).some((name) => kept.get(name)!.length)),
    /** Its records, each of which needs a number. */
    ids: [...shown],
    /** The lines, for the records that may be read. `above` tells whether a record stands above with its text. */
    lines(numberOf: (id: string) => number | undefined, above: (id: string) => boolean) {
      if (!shown.size) return [];
      const written = names.flatMap((name) => {
        const items = kept.get(name)!.flatMap(({ source, text }) => { const number = numberOf(source.id); return number ? [`[${number}] ${text(above(source.id))}`] : []; });
        return items.length ? [{ name, lines: [heading(name), ...items] }] : [];
      });
      return written.length ? [written[0]!.name === 'asked' ? intro : INTRO, ...written.flatMap(({ lines }) => lines)] : [];
    },
  };
}
