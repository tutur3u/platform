import type { Store } from '../db/store';
import type { RecordData } from '../domain/fields';
import { CONTACTS } from '../mind/types';
import { plain } from '../mind/names';
import { line } from '../review/records';
import { around } from './connected';
import { workRows } from './direct';
import { readable, sourceOf } from './evidence';
import { namesOf } from './organizations';
import { type Candidate, type FillOptions, NEVER_READ, type Organization, ORGANIZATIONS, type Reason } from './types';

const SHOWN = 12;
const SOURCES = 5;
/** A longer value is a sentence, not a name. */
const NAME = 80;
/** Mail anyone can have, so the part after the @ names no organization. */
const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.com.vn', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'mail.ru', 'qq.com', '163.com', '126.com', 'naver.com', 'fastmail.com', 'hey.com', 'tutanota.com']);
/** What a field that names an organization is called. */
const FIELD = new Set(['organisation', 'organization', 'company', 'employer', 'client', 'customer', 'owner', 'agency', 'studio', 'school', 'department',
  'tổ chức', 'công ty', 'cơ quan', 'đơn vị', 'khách hàng', 'chủ đầu tư', 'chủ sở hữu', 'trường', 'phòng ban']);

/** One spelling for all: "Harbor-Lab", "harbor lab" and "Harbor Lab." are the same name. */
export const keyOf = (name: string) => plain(name).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

interface Input { store: Store; options: FillOptions; me: string | null; names: readonly string[]; organizations: readonly Organization[]; answered: readonly string[] }
type Row = { id: string; data: RecordData };
type Found = { spellings: Map<string, number>; reasons: Map<Reason['kind'], { ids: string[]; text?: string }>; domains: Set<string> };

const WEIGHT: Record<Reason['kind'], number> = { contact: 100, role: 80, domain: 60, people: 10, field: 5 };

/**
 * Organizations the person may belong to, by name, each with why it is asked about. Everything is read from saved records.
 * Whether they belong to it is always for them to say: a client or a partner looks the same from here.
 */
export function find({ store, options, me, names, organizations, answered }: Input): Candidate[] {
  const allowed = readable(options);
  const live = (collection: string) => (store.db.query('SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0 ORDER BY updated_at DESC LIMIT 20000')
    .all(collection) as { id: string; data: string }[]).filter(({ id }) => allowed({ id, collectionId: collection })).map(({ id, data }): Row => ({ id, data: JSON.parse(data) as RecordData }));
  const contacts = live(CONTACTS);
  const found = new Map<string, Found>();
  const add = (raw: string, kind: Reason['kind'], id: string, text?: string) => {
    const name = line(raw, NAME + 1);
    const key = keyOf(name);
    if (key.length < 2 || name.length > NAME) return;
    const item = found.get(key) ?? { spellings: new Map(), reasons: new Map(), domains: new Set() };
    item.spellings.set(name, (item.spellings.get(name) ?? 0) + 1);
    const reason = item.reasons.get(kind) ?? { ids: [] };
    if (!reason.ids.includes(id)) reason.ids.push(id);
    item.reasons.set(kind, { ...reason, text: reason.text ?? text });
    found.set(key, item);
  };

  const self = contacts.find(({ id }) => id === me);
  const place = (row: Row) => String(row.data.organisation ?? '').trim();
  const places = (row: Row) => place(row).split(/[;\n]/).map((name) => name.trim()).filter(Boolean);
  if (self) {
    for (const name of places(self)) add(name, 'contact', self.id);
    for (const { role, place: at, record } of workRows({ store, options, me: self.id })) if (at) add(at, 'role', record.id, role);
  }

  // Companies of contacts count when the person is linked with someone there, or knows two people there.
  const near = self ? around(store, [self.id]).get(self.id)! : new Set<string>();
  const groups = Map.groupBy(contacts.filter((row) => row.id !== me).flatMap((row) => places(row).map((name) => ({ id: row.id, name }))), ({ name }) => keyOf(name));
  /** What the people at each mail domain call the place, and how many of them do. */
  const domains = new Map<string, Map<string, number>>();
  for (const [key, rows] of groups) {
    if (rows.length > 1 || near.has(rows[0]!.id) || found.has(key)) for (const { id, name } of rows) add(name, 'people', id);
  }
  for (const row of contacts) for (const domain of domainsOf(row)) for (const name of places(row)) {
    const called = domains.get(domain) ?? new Map<string, number>();
    domains.set(domain, called.set(name, (called.get(name) ?? 0) + 1));
    found.get(keyOf(name))?.domains.add(domain);
  }
  if (self) for (const domain of domainsOf(self)) {
    // Named the way the person or most people there call it, and otherwise after its address.
    const name = places(self)[0] || [...domains.get(domain) ?? []].sort((a, b) => b[1] - a[1])[0]?.[0] || domain;
    add(name, 'domain', self.id, domain);
    found.get(keyOf(name))?.domains.add(domain);
  }

  for (const collection of store.listCollections()) {
    if (collection.id === CONTACTS || collection.id === ORGANIZATIONS || NEVER_READ.includes(collection.id)) continue;
    const keys = collection.fields.slice(1).filter(({ type, label, key }) => type === 'text' && (FIELD.has(keyOf(label)) || FIELD.has(keyOf(key)))).map(({ key }) => key);
    if (keys.length) for (const row of live(collection.id)) for (const key of keys) if (row.data[key]) {
      for (const name of String(row.data[key]).replace(/\[\[([^\]|]*)(?:\|[^\]]*)?\]\]/g, '$1').split(/[;\n]/)) add(name, 'field', row.id, collection.name);
    }
  }

  // A person can own a project too. A contact without an organization can be a company, so it only outweighs an owner.
  const titles = contacts.map((row) => ({ key: keyOf(String(row.data.name ?? '')), at: keyOf(place(row)) }));
  const people = new Set([...names.map(keyOf), ...titles.filter(({ key, at }) => at && at !== key).map(({ key }) => key)]);
  const maybe = new Set(titles.filter(({ at }) => !at).map(({ key }) => key));
  const known = new Set(organizations.flatMap(({ data }) => namesOf(data).map(keyOf)));
  const gone = new Set(answered.map(keyOf));
  const own = organizations.map((item) => ({ id: item.id, names: namesOf(item.data), domains: new Set(namesOf(item.data).flatMap((name) => [...found.get(keyOf(name))?.domains ?? []])) }));
  return [...found].filter(([key, { reasons }]) => !people.has(key) && !(maybe.has(key) && [...reasons.keys()].every((kind) => kind === 'field')) && !known.has(key) && !gone.has(key)).map(([, { spellings, reasons, domains: at }]) => {
    const [name = '', ...rest] = [...spellings].sort((a, b) => b[1] - a[1]).map(([spelling]) => spelling);
    const score = [...reasons].reduce((sum, [kind, { ids }]) => sum + WEIGHT[kind] * (kind === 'people' || kind === 'field' ? Math.min(ids.length, 5) : 1), 0);
    return { score, name, rest, reasons, at };
  }).sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1)).slice(0, SHOWN).map(({ name, rest, reasons, at }) => ({
    name, spellings: rest,
    reasons: [...reasons].sort((a, b) => WEIGHT[b[0]] - WEIGHT[a[0]]).map(([kind, { ids, text }]) => (
      { kind, n: ids.length, ...(text && { text }), sources: ids.slice(0, SOURCES).flatMap((id) => sourceOf(store, store.getRecord(id)) ?? []) })),
    like: own.filter((item) => item.names.some((other) => alike(name, other)) || [...at].some((domain) => item.domains.has(domain))).map(({ id }) => id),
  }));
}

function domainsOf(row: Row) {
  return [...String(row.data.email ?? '').slice(0, 2_000).toLowerCase().matchAll(/@([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4})/g)].map((match) => match[1]!).filter((domain) => !PUBLIC_MAIL.has(domain));
}

/** Whether two names may mean the same: one holds all words of the other, or is made of its first letters. Only ever a question. */
export function alike(a: string, b: string) {
  const [short, long] = [keyOf(a).split(' '), keyOf(b).split(' ')].sort((x, y) => x.length - y.length) as [string[], string[]];
  if (short.join('').length < 2) return false;
  if (short.join('').length >= 4 && short.every((word) => long.includes(word))) return true;
  return short.length === 1 && long.length > 1 && short[0] === long.map((word) => [...word][0]).join('');
}
