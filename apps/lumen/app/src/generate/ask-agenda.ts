import type { LinkedRecord } from '../db/links';
import type { Collection, Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { repeatIn } from '../domain/repeat-records';
import { finished, isStatus, RULES } from '../guidance/facts';
import { comingUp } from '../guidance/repeats';
import { openWork, workDays } from '../mind/open-work';
import { LIBRARY, SAID } from '../mind/types';
import { knownChoice } from '../ui/lib/choices';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import { isAsOf } from '../ui/lib/record-values';
import type { AskBudget, AskSource } from './ask-context';
import { daysApart } from './ask-order';

/** The most lines of each part, the most text in all, and the most records read from one dataset. */
const MOST = { overdue: 4, next: 5, later: 4, running: 4, latest: 5, open: 3, chars: 2_000, title: 80, read: 200 } as const;
const HEADINGS = {
  overdue: 'Overdue', next: `Today and the next ${RULES.soon} days`, later: 'After that', running: 'Going on now', latest: 'Latest dated record of each dataset', open: 'Open, without a date',
} as const;
type Part = keyof typeof HEADINGS;
interface Item { id: string; title: string; collectionId: string; about: string; rank: number }

const INTRO = 'Found by date, not by the words of the question. If the question is about now, plans or priorities, start with what is overdue and what comes next here. For any other question, leave this list out:';
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
/** The day a file was changed. It says how old the text is, never that something happens on that day. */
const fileDay = (collectionId: string, field: Pick<Field, 'key'>) => collectionId === LIBRARY && field.key === 'modified';
const STARTED = new Set(['active', 'in_progress', 'in_review']);

/** The records one question may read. */
export interface AskScope { collections: readonly Pick<Collection, 'id'>[]; ids?: readonly string[] }

/**
 * What is late, close, going on and new, by the dates and states of the records alone. It goes along with every
 * question, so that no list of words has to decide which questions are about time. The model decides that.
 */
function readAgenda(store: Store, scope: AskScope, now: number) {
  const { today, until } = workDays(now);
  const allowed = new Set(scope.collections.map(({ id }) => id));
  for (const id of SAID) allowed.delete(id);
  const chosen = scope.ids && new Set(scope.ids);
  const readable = (item: { id: string; collectionId: string }) => allowed.has(item.collectionId) && (!chosen || chosen.has(item.id));
  const collections = store.listCollections().filter(({ id }) => allowed.has(id));
  const away = (day: string) => relative.format(daysApart(today, day), 'day');
  const on = (day: string) => `${weekday.format(dayOf(day)!)} ${day}, ${away(day)}`;
  const parts: Record<Part, Item[]> = { overdue: [], next: [], later: [], running: [], latest: [], open: [] };

  for (const { id, collectionId, title, date, high } of openWork(store).filter(readable)) {
    const item = { id, title, collectionId, about: `due ${on(date)}${high ? ', high priority' : ''}` };
    if (date < today) parts.overdue.push({ ...item, rank: -daysApart(date, today) - (high ? 0 : 100_000) });
    else parts[date <= until ? 'next' : 'later'].push({ ...item, rank: -daysApart(today, date) });
  }
  // Of what is late, the important comes first and then the most recent. Old leftovers are rarely what matters.
  for (const { id, collectionId, title, day } of comingUp(store, today, RULES.soon).filter(readable)) {
    parts.next.push({ id, title, collectionId, about: on(day), rank: -daysApart(today, day) });
  }

  const ids = chosen ? JSON.stringify([...chosen]) : null;
  const read = (collection: Collection, where: string, days: string[]) => (store.db.query(`SELECT id, data FROM records
    WHERE collection_id = ?1 AND deleted = 0 AND synthetic = 0 AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2))) AND ${where} LIMIT ${MOST.read}`)
    .all(collection.id, ids, ...days) as { id: string; data: string }[]).map((row) => ({ id: row.id, data: JSON.parse(row.data) as RecordData }));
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
        if (first.day < today && last.day > first.day) parts.running.push({ ...item(row), about: `${first.day} to ${last.day}`, rank: -daysApart(today, last.day) });
        else parts[first.day <= until ? 'next' : 'later'].push({ ...item(row), about: `${last.day === first.day ? '' : `until ${last.day}, `}${on(first.day)}`, rank: -daysApart(today, first.day) });
      }
      // Work with a due date and things with a beginning and an end have their own parts.
      if (due || dates.length > 1) continue;
      const [newest] = read(collection, `${sql(dates[0]!)} < ?3 ORDER BY ${sql(dates[0]!)} DESC`, [today]);
      const day = newest && String(newest.data[dates[0]!.key]);
      if (day && dayOf(day) !== null) parts.latest.push({ ...item(newest), about: `${day}, ${away(day)}`, rank: -daysApart(day, today) });
      continue;
    }
    if (changed) {
      const [newest] = read(collection, `${sql(changed)} <= ?3 ORDER BY ${sql(changed)} DESC`, [today]);
      const day = newest && String(newest.data[changed.key]);
      if (day && dayOf(day) !== null) parts.latest.push({ ...item(newest), about: `file changed ${day}, ${away(day)}`, rank: -daysApart(day, today) });
      continue;
    }
    const state = fields.find((field) => field.type === 'choice' && isStatus(field));
    if (!state) continue;
    for (const row of read(collection, `${due ? `coalesce(${sql(due)}, '') = ''` : '1'} AND ${sql(state)} IS NOT NULL ORDER BY updated_at DESC`, [])) {
      if (finished(fields, row.data)) continue;
      const value = String(row.data[state.key]);
      parts.open.push({ ...item(row), about: value.slice(0, 40), rank: Number(STARTED.has(knownChoice(value) ?? '')) + Number(row.data.priority === 'high') });
    }
  }
  return parts;
}

/**
 * The agenda for one question, inside `most` of whatever `size` counts. `size` is what it takes, and `addTo` puts it
 * after the records. A record that was already sent keeps its number and every other one gets the next, so all can be cited.
 */
export function agendaFor(store: Store, scope: AskScope, now: number, { most, size }: AskBudget) {
  const parts = readAgenda(store, scope, now);
  const names = Object.keys(HEADINGS) as Part[];
  for (const name of names) parts[name].sort((a, b) => b.rank - a.rank);
  const collections = new Map(store.listCollections().map(({ id, name }) => [id, name]));
  // Only what is late is read in full, so only that has a total. The words are those the instructions trust for totals.
  const heading = (name: Part) => `${HEADINGS[name]}${name === 'overdue' && parts.overdue.length > MOST.overdue ? ` (Counted by Lumen: ${parts.overdue.length})` : ''}:`;
  const kept = new Map<Part, { source: LinkedRecord; text: string }[]>(names.map((name) => [name, []]));
  const shown = new Set<string>();
  let used = size(INTRO) + 1;
  let chars = INTRO.length + 1;
  // The parts take turns, so that a small window still holds some of each.
  for (let turn = 0; turn < Math.max(...names.map((name) => MOST[name])); turn += 1) {
    for (const name of names) {
      const item = turn < MOST[name] ? parts[name][turn] : undefined;
      const source = item && !shown.has(item.id) ? store.links.describe(item.id) : null;
      if (!item || !source) continue;
      const text = `${JSON.stringify(item.title.slice(0, MOST.title))} (${JSON.stringify(collections.get(item.collectionId))}): ${item.about}`;
      const line = `${kept.get(name)!.length ? '' : `${heading(name)}\n`}[200] ${text}\n`;
      if (used + size(line) > most || chars + line.length > MOST.chars) continue;
      used += size(line);
      chars += line.length;
      shown.add(item.id);
      kept.get(name)!.push({ source, text });
    }
  }
  return {
    size: shown.size ? used : 0,
    /** Whether something is about to happen or going on, so the records are not all old. */
    current: Boolean((['next', 'later', 'running'] as const).some((name) => kept.get(name)!.length)),
    addTo({ lines, numbered }: { lines: string[]; numbered: AskSource[] }) {
      if (!shown.size) return;
      const places = new Map(numbered.map(({ id }, index) => [id, index + 1] as const).reverse());
      lines.push(INTRO);
      for (const name of names) {
        const items = kept.get(name)!;
        if (items.length) lines.push(heading(name));
        for (const { source, text } of items) lines.push(`[${places.get(source.id) ?? numbered.push({ ...source, linked: false })}] ${text}`);
      }
    },
  };
}
