import { plainText } from '../domain/plain-text';
import type { Store, StoredRecord } from '../db/store';
import { type Birthday, birthdayField, birthdayOf, birthdaysIn, nextBirthday, saysBirthday } from '../domain/birthday';
import type { Field, RecordData } from '../domain/fields';
import { excerpt } from '../review/records';
import type { Fact } from './types';

const EVENTS = 'default-events';
const CONTACTS = 'default-contacts';
/** Birthdays offered at once. */
const OFFERS = 3;

const holds = (text: string, name: string) => {
  const at = ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ').toLocaleLowerCase()} `;
  const words = name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLocaleLowerCase();
  return words !== '' && at.includes(` ${words} `);
};

/** A contact's birthday when it is close, or days written elsewhere that could be it. Nothing is changed. */
export function birthdayFacts(store: Store, record: StoredRecord, fields: Field[], around: string[], today: string, soon: number): Fact[] {
  const field = record.collectionId === CONTACTS ? birthdayField(fields) : undefined;
  if (!field) return [];
  const saved = record.data[field.key];
  const birthday: Birthday | null = birthdayOf(saved);
  if (birthday) {
    const next = nextBirthday(birthday, today);
    return next.days > soon ? [] : [{ key: `birthday:${next.date}`, kind: 'birthday', record: null, field: field.key, value: String(saved), date: next.date }];
  }
  if (saved) return [];
  const offers = new Map<string, Fact>();
  const offer = (value: string, from: Pick<Fact, 'record' | 'reason'>) => {
    // A date field cannot hold a day without its year.
    if (field.type === 'date' && value.startsWith('--')) return;
    if (!offers.has(value)) offers.set(value, { key: `birth:${value}`, kind: 'birth', field: field.key, value, ...from });
  };
  for (const { key, type } of fields.slice(1)) {
    const text = record.data[key];
    if ((type !== 'text' && type !== 'longtext') || typeof text !== 'string') continue;
    for (const { value, line } of birthdaysIn(text, Number(today.slice(0, 4)))) offer(value, { record: null, reason: excerpt(plainText(line), 120) });
  }
  for (const event of birthdayEvents(store, record, fields[0]!.key, new Set(around))) {
    const start = birthdayOf(event.data.start_date);
    // The event says which day, not which year the person was born.
    if (start) offer(`-${event.data.start_date!.toString().slice(4)}`, { record: store.links.describe(event.id) });
  }
  // The same day with its year says more than without it.
  return [...offers.values()].filter(({ value }) => !(value!.startsWith('--') && [...offers.keys()].some((other) => other !== value && other.slice(4) === value!.slice(1)))).slice(0, OFFERS);
}

/** Birthday events that name this contact, or that are linked to it and name nobody else. */
function birthdayEvents(store: Store, record: StoredRecord, nameKey: string, linked: Set<string>) {
  const rows = store.db.query(`SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = ?
    AND (json_extract(data, '$.title') LIKE '%birthday%' OR json_extract(data, '$.title') LIKE '%b%day%' OR json_extract(data, '$.title') LIKE '%sinh nh%')
    ORDER BY updated_at DESC LIMIT 500`).all(EVENTS, record.synthetic ? 1 : 0) as { id: string; data: string }[];
  const events = rows.map(({ id, data }) => ({ id, data: JSON.parse(data) as RecordData })).filter(({ data }) => saysBirthday(String(data.title)));
  if (!events.length) return [];
  const own = String(record.data[nameKey] ?? '');
  const others = (store.db.query("SELECT DISTINCT json_extract(data, '$.' || ?) AS name FROM records WHERE collection_id = ? AND id != ? AND deleted = 0")
    .all(nameKey, CONTACTS, record.id) as { name: string | null }[]).flatMap(({ name }) => name ? [name] : []);
  return events.filter(({ id, data }) => {
    const title = String(data.title);
    const named = others.filter((name) => holds(title, name));
    // "Mai Anh's birthday" is not Mai's.
    return holds(title, own) ? !named.some((name) => name.length > own.length && holds(name, own)) : linked.has(id) && !named.length;
  });
}
