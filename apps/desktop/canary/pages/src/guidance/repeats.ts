import { createHash } from 'node:crypto';
import type { Store, StoredRecord } from '../db/store';
import { birthdayField, birthdayOf } from '../domain/birthday';
import type { Field } from '../domain/fields';
import { birthdayRepeat, parseRepeat, type Repeat, REPEAT, REPEATS, isRepeat, ruleText, within } from '../domain/repeat';
import { addDays, daysBetween, onOrAfter } from '../domain/repeat-dates';
import { localToday, repeatIn } from '../domain/repeat-records';
import { plainTitle, rhythmOf } from '../domain/repeat-rhythm';
import { type RepeatFound, repeatsIn, saysWhat, taskTitle } from '../domain/repeat-words';
import { SAID } from '../mind/types';
import { isAsOf } from '../ui/lib/record-values';
import type { Fact } from './types';

const EVENTS = 'default-events';
const CONTACTS = 'default-contacts';
const OFFERS = 2;
const READ = 5_000;
const EVIDENCE = 5;
const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined);

/** A repeating event that is close, or a repeat the record's own words describe. Nothing is changed. */
export function repeatFacts(store: Store, record: StoredRecord, fields: Field[], today: string, soon: number): Fact[] {
  const { collectionId, data } = record;
  const own = fields.some((field) => isRepeat({ id: collectionId }, field));
  // A task or event whose repeat field was taken away is left alone.
  if (SAID.includes(collectionId) || (!own && REPEATS[collectionId])) return [];
  const repeat = repeatIn(collectionId, data);
  if (repeat) {
    if (collectionId !== EVENTS || often(repeat)) return [];
    const next = onOrAfter(repeat, today);
    return next && next <= addDays(today, soon) ? [{ key: `repeats:${next}`, kind: 'repeats', record: null, date: next, value: String(data.repeat) }] : [];
  }
  if (data.repeat) return [];
  const texts = fields.filter(({ key, type }) => (type === 'text' || type === 'longtext') && key !== REPEAT.key).map(({ key }) => data[key]).filter((value) => typeof value === 'string');
  const found = new Map<string, RepeatFound>();
  for (const item of repeatsIn(texts.join('\n'), today)) if (own || item.ask === 'lunar' || saysWhat(item)) found.set(item.rule ?? item.phrase, item);
  return [...found.values()].slice(0, OFFERS).map((item) => {
    const { phrase, rule, ask, options } = own ? settle(item, day(data[REPEATS[collectionId]!])) : item;
    const about = createHash('sha256').update(`${ask ?? ''}\n${rule ?? ''}\n${phrase.toLocaleLowerCase()}`).digest('hex').slice(0, 16);
    return { key: `repeat:${about}`, kind: 'repeat', record: null, ...(own ? { field: REPEAT.key } : { label: taskTitle(item) }), reason: phrase, ...(rule && { value: rule }), ...(ask && { ask }), ...(options && { options }) };
  });
}

/** Records of the same name on regular days. Only counted, never read by a model, and only offered. */
export function rhythmFacts(store: Store, record: StoredRecord, fields: Field[], today: string): Fact[] {
  const { collectionId, data } = record;
  const title = fields[0]!.key;
  const at = fields.find((field) => field.type === 'date' && (REPEATS[collectionId] ? field.key === REPEATS[collectionId] : !isAsOf(field)))?.key;
  const name = plainTitle(String(data[title] ?? ''));
  if (!at || !name || !day(data[at])) return [];
  const same = (value: unknown) => typeof value === 'string' && plainTitle(value).toLocaleLowerCase() === name.toLocaleLowerCase();
  const rows = store.db.query(`SELECT id, json_extract(data, '$.' || ?) AS title, json_extract(data, '$.' || ?) AS day FROM records
    WHERE collection_id = ? AND deleted = 0 AND synthetic = ? ORDER BY updated_at DESC LIMIT ?`)
    .all(title, at, collectionId, record.synthetic ? 1 : 0, READ) as { id: string; title: unknown; day: unknown }[];
  const similar = rows.filter((row) => day(row.day) && same(row.title)).sort((a, b) => String(a.day).localeCompare(String(b.day)));
  const found = rhythmOf(similar.map((row) => String(row.day)), today);
  if (!found) return [];
  const repeating = store.db.query("SELECT json_extract(data, '$.title') AS title FROM records WHERE collection_id IN ('default-tasks', 'default-events') AND deleted = 0 AND json_extract(data, '$.repeat') IS NOT NULL").all() as { title: unknown }[];
  if (repeating.some((row) => same(row.title))) return [];
  const latest = similar.at(-1)!;
  const about = createHash('sha256').update(`${name.toLocaleLowerCase()}\n${found.rule}`).digest('hex').slice(0, 16);
  return [{
    key: `rhythm:${about}`, kind: 'rhythm', record: store.links.describe(latest.id), date: found.last, value: found.value, missed: found.missed,
    label: new Set(similar.map((row) => row.title)).size === 1 ? String(latest.title) : name,
    days: similar.slice(-EVIDENCE).flatMap((row) => { const linked = store.links.describe(row.id); return linked ? [{ date: String(row.day), record: linked }] : []; }),
  }];
}

/** The record's own date says which day "monthly" means, except where the last day of a month has two meanings. */
function settle(found: RepeatFound, at: string | undefined): RepeatFound {
  if (found.ask !== 'day' || !at || !found.rule) return found;
  const { ask: _, ...rest } = found;
  const rule = parseRepeat(found.rule);
  const last = Number(addDays(at, 1).slice(8)) === 1;
  if (rule?.freq !== 'MONTHLY' || !last) return rest;
  return { phrase: found.phrase, ask: 'meaning', options: [{ rule: ruleText({ ...rule, monthDays: [-1] }) }, { rule: found.rule }] };
}

/** Too often to be news: every day, or most days. */
const often = (repeat: Repeat) => within(repeat) || (repeat.freq === 'DAILY' && repeat.interval < 7) || (repeat.freq === 'WEEKLY' && repeat.days.length > 2);

export interface Occurrence { id: string; collectionId: string; kind: 'event' | 'task' | 'birthday'; title: string; day: string; end: string; }

/** Every day a repeating event, a repeating task or a birthday falls on in a range. Computed when asked, never saved as records. */
export function occurrences(store: Store, from: string, to: string, today = localToday()): Occurrence[] {
  const out: Occurrence[] = [];
  const contacts = store.listCollections().find(({ id }) => id === CONTACTS);
  const birthday = contacts && birthdayField(contacts.fields);
  const rows = store.db.query(`SELECT id, collection_id, data FROM records WHERE deleted = 0 AND (
      (collection_id IN ('default-tasks', 'default-events') AND json_extract(data, '$.repeat') IS NOT NULL)
      OR (collection_id = ?1 AND json_extract(data, '$.' || ?2) IS NOT NULL))`)
    .all(CONTACTS, birthday?.key ?? 'birthday') as { id: string; collection_id: string; data: string }[];
  for (const row of rows) {
    const data = JSON.parse(row.data) as StoredRecord['data'];
    const add = (kind: Occurrence['kind'], title: unknown, at: string, length = 0) => out.push({ id: row.id, collectionId: row.collection_id, kind, title: String(title ?? ''), day: at, end: addDays(at, length) });
    if (row.collection_id === CONTACTS) {
      const born = birthday && birthdayOf(data[birthday.key]);
      if (born) for (const at of daysBetween(birthdayRepeat({ ...born, year: undefined }), from, to)) add('birthday', data[contacts!.fields[0]!.key], at);
      continue;
    }
    const repeat = repeatIn(row.collection_id, data);
    if (!repeat) continue;
    if (row.collection_id === EVENTS) {
      const length = Math.max(0, Math.round((Date.parse(String(data.end_date)) - Date.parse(String(data.start_date))) / 86_400_000)) || 0;
      for (const at of daysBetween(repeat, addDays(from, -length), to)) add('event', data.title, at, length);
      continue;
    }
    const due = day(data.due_date);
    if (!due || data.done === true) continue;
    // A task's next day is its due date, also when that has passed. The days after it follow the rule.
    if (due >= from && due <= to) add('task', data.title, due);
    const later = addDays(due >= today ? due : today, 1);
    for (const at of daysBetween(repeat, later > from ? later : from, to)) add('task', data.title, at);
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));
}

/** Repeating events and birthdays of the next days, each once. Repeats that come round most days are left out. */
export function comingUp(store: Store, today: string, days: number) {
  const seen = new Set<string>();
  return occurrences(store, today, addDays(today, days), today).filter(({ id, kind, collectionId }) => {
    if (kind === 'task' || seen.has(id)) return false;
    seen.add(id);
    const repeat = kind === 'event' ? repeatIn(collectionId, store.getRecord(id).data) : null;
    return !repeat || !often(repeat);
  });
}
