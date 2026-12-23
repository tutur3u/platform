import type { Store, StoredRecord } from '../db/store';
import { type RecordData, relationIds } from '../domain/fields';
import { DEFAULT_COLLECTIONS } from '../domain/templates';
import { finished } from '../guidance/facts';
import { CONTACTS, LIBRARY } from '../mind/types';
import { plain } from '../mind/names';
import { line } from '../review/records';
import { around } from './connected';
import { type About, readable, says, sourceOf } from './evidence';
import { isPast, mentions, Organizations } from './organizations';
import { type DataField, type FillOptions, ORGANIZATIONS, type Source } from './types';

/** What a field or a line that states someone's role is called. */
const ROLE = new Set(['role', 'roles', 'job title', 'position', 'vai trò', 'chức vụ', 'chức danh', 'vị trí công việc']);
const isRole = (label: string) => ROLE.has(plain(label).replaceAll('_', ' ').trim());
/** A link to the one who leads somebody, which says nothing about what that one does. */
const LEADS = /\b(?:reports? to|reporting|managers?|managed by|boss|supervisors?|supervised by|leads?|leaders?|led by)\b|quản lý|cấp trên|báo cáo|trưởng nhóm|người phụ trách/u;
export const PEOPLE = 8;
/** A record linked with more than this many others says little about who works together. */
const HUB = 30;

export interface Direct { text: string; sources: Source[] }

interface Input {
  store: Store; options: FillOptions; me: string; roots: readonly string[]; current: string;
  locale: 'en' | 'vi';
}

const at = { en: (place: string) => `At ${place}`, vi: (place: string) => `Làm tại ${place}` };
/** Title text that can stand inside [[ ]]. */
const linkable = (title: string) => line(title, 200).replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim();

/** Reads a name, a role or the people around someone from saved records. Null when none says it. */
export function readDirect(field: DataField, input: Input): Direct | null {
  if (!readable(input.options)({ id: input.me, collectionId: CONTACTS })) return null;
  return field === 'name' ? name(input) : field === 'role' ? role(input) : people(input);
}

function name({ store, me }: Input): Direct | null {
  const source = sourceOf(store, store.getRecord(me));
  const text = line(source?.title ?? '', 200);
  return text && source ? { text, sources: [source] } : null;
}

/** "Role: designer" on a line of its own. */
function roleLine(text: string) {
  for (const row of text.slice(0, 20_000).split('\n')) {
    const colon = row.slice(0, 40).search(/[:：]/);
    if (colon > 0 && isRole(row.slice(0, colon).replace(/[*_>#-]/g, ' '))) return line(row.slice(colon + 1).replace(/^[\s*_]+|[\s*_]+$/g, ''), 120);
  }
  return '';
}

interface Work { role: string; place: string; record: StoredRecord }

/** What every other contact is called. */
function others(store: Store, me: string) {
  const title = store.getCollection(CONTACTS).fields[0]!.key;
  const rows = store.db.query('SELECT json_extract(data, ?) AS title FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0 AND id != ?').all(`$."${title}"`, CONTACTS, me) as { title: unknown }[];
  return new Set(rows.map((row) => plain(String(row.title ?? ''))));
}

/**
 * Rows of any dataset with a role field that are about the person, such as one for each place they work. A row that points
 * to contacts is about them only when it points to nobody else, and not only as the one somebody reports to. One that points
 * to nobody is about them only when its title is their full name, and no other contact has it. A nickname is never enough.
 */
export function workRows({ store, options, me }: Pick<Input, 'store' | 'options' | 'me'>): Work[] {
  const allowed = readable(options);
  const called = plain(String(store.getRecord(me).data.name ?? ''));
  const taken = others(store, me);
  const found: Work[] = [];
  for (const collection of store.listCollections()) {
    const key = collection.fields.find((item, index) => index > 0 && (item.type === 'text' || item.type === 'choice') && (isRole(item.label) || isRole(item.key)))?.key;
    if (!key || collection.id === CONTACTS || collection.id === ORGANIZATIONS) continue;
    const relations = collection.fields.filter((item) => item.type === 'relation' && item.target === CONTACTS);
    const title = collection.fields[0]!.key;
    const rows = store.db.query('SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0 ORDER BY updated_at DESC LIMIT 5000').all(collection.id) as { id: string; data: string }[];
    for (const row of rows) {
      if (!allowed({ id: row.id, collectionId: collection.id })) continue;
      const data = JSON.parse(row.data) as RecordData;
      const value = line(String(data[key] ?? ''), 120);
      if (!value) continue;
      const heading = line(String(data[title] ?? ''), 120);
      const named = plain(String(data[title] ?? ''));
      const people = relations.flatMap((item) => relationIds(data[item.key]));
      if (people.some((id) => id !== me)) continue;
      const about = relations.some((item) => !LEADS.test(plain(item.label).replaceAll('_', ' ')) && relationIds(data[item.key]).length > 0);
      if (people.length && !about) continue;
      // Someone else's row can point to the person too.
      if (people.length && (named === called || !taken.has(named))) found.push({ role: value, place: named === called ? '' : heading, record: store.getRecord(row.id) });
      else if (!people.length && called && named === called && !taken.has(called)) found.push({ role: value, place: '', record: store.getRecord(row.id) });
    }
  }
  return found;
}

/** What the person's own contact says about their work. */
function contactWork(store: Store, me: string): Work {
  const record = store.getRecord(me);
  return { role: roleLine(String(record.data.note ?? '')), place: line(String(record.data.organisation ?? ''), 120), record };
}

const unique = <T extends { text: string }>(items: T[]) => items.filter((item, index) => items.findIndex(({ text }) => plain(text) === plain(item.text)) === index);
const drawn = (store: Store, items: { text: string; record: StoredRecord }[]): Direct | null =>
  items.length ? { text: items.map(({ text }) => text).join('; '), sources: items.flatMap(({ record }) => sourceOf(store, record) ?? []) } : null;

/** The role in each of their organizations, what their contact states, and every record that gives them one. */
function role(input: Input): Direct | null {
  const { store, options, me, locale } = input;
  const allowed = readable(options);
  const own = contactWork(store, me);
  const found: Work[] = new Organizations(store).list().filter(({ id, data }) => data.my_role && !isPast(data) && allowed({ id, collectionId: ORGANIZATIONS }))
    .map(({ id, name: place, data }) => ({ role: line(String(data.my_role), 120), place: line(place, 120), record: store.getRecord(id) }));
  if (own.role) found.unshift(own);
  found.push(...workRows(input));
  const stated = found.map((item) => ({ text: [item.role, item.place].filter(Boolean).join(', '), record: item.record }));
  if (!stated.length && own.place) stated.push({ text: at[locale](own.place), record: own.record });
  return drawn(store, unique(stated).slice(0, 4));
}

/**
 * Contacts linked with the person, or with the same records as them. What a link is called stays out, as it can say
 * something private. People already written down are kept as they are.
 */
function people({ store, options, me, roots, current }: Input): Direct | null {
  const allowed = readable(options);
  const own = new Set(roots);
  const first = [...around(store, roots).values()].flatMap((ids) => [...ids]).filter((id) => !own.has(id));
  const score = new Map<string, number>();
  const add = (id: string, points: number) => score.set(id, (score.get(id) ?? 0) + points);
  for (const id of new Set(first)) add(id, 2);
  for (const [id, others] of around(store, [...new Set(first)])) {
    const found = store.links.describe(id);
    if (!found || !allowed(found) || others.size > HUB) continue;
    for (const other of others) if (!own.has(other) && other !== me) add(other, 1 / Math.log2(1 + Math.max(1, others.size)));
  }
  const known = plain(current);
  const lines: Lines = new Map();
  for (const [id] of [...score].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    const found = store.links.describe(id);
    if (!found || found.collectionId !== CONTACTS || !allowed(found)) continue;
    const title = linkable(found.title);
    if (!title || mentions(known, plain(title)) || lines.has(plain(title))) continue;
    const record = store.getRecord(id);
    if (record.synthetic) continue;
    const organisation = linkable(String(record.data.organisation ?? '')).slice(0, 120);
    lines.set(plain(title), { text: `[[${title}]]${organisation && `, ${organisation}`}`, record });
    if (lines.size >= PEOPLE) break;
  }
  return added(store, current, lines);
}

type Lines = Map<string, { text: string; record: StoredRecord }>;
/** What is written already stays, and what was found goes below it. */
function added(store: Store, current: string, lines: Lines): Direct | null {
  if (!lines.size) return null;
  const found = [...lines.values()];
  return { text: [...(current ? [current] : []), ...found.map(({ text }) => text)].join('\n'), sources: found.flatMap(({ record }) => sourceOf(store, record) ?? []) };
}

type OrganizationInput = Omit<Input, 'me' | 'roots'> & { me: string | null; organization: About };

/** The same for an organization: the person's role there, its people and its projects. */
export function readOrganization(field: 'my_role' | 'people' | 'projects', input: OrganizationInput): Direct | null {
  const { store, me, organization } = input;
  const called = organization.names.map(plain);
  if (field === 'my_role') {
    if (!me || !readable(input.options)({ id: me, collectionId: CONTACTS })) return null;
    const own = contactWork(store, me);
    const work = [...(own.role ? [own] : []), ...workRows({ ...input, me })].filter(({ place }) => says(place, organization));
    return drawn(store, unique(work.map((item) => ({ text: item.role, record: item.record }))).slice(0, 3));
  }
  return listed(field, input, called);
}

/** Records linked to an organization or with its name in a field of their own, the most linked first. */
function listed(field: 'people' | 'projects', { store, options, me, current, organization }: OrganizationInput, called: string[]): Direct | null {
  const allowed = readable(options);
  const linked = around(store, [organization.id]).get(organization.id)!;
  const collections = new Map(store.listCollections().map((item) => [item.id, item]));
  const builtin = new Set([...DEFAULT_COLLECTIONS.map(({ id }) => id), LIBRARY, ORGANIZATIONS]);
  const rows = store.db.query(`SELECT id, collection_id AS collectionId, data FROM records WHERE deleted = 0 AND synthetic = 0 AND (collection_id = ?1) = ?2
    ORDER BY updated_at DESC, rowid DESC LIMIT 20000`).all(CONTACTS, field === 'people' ? 1 : 0) as { id: string; collectionId: string; data: string }[];
  const found = rows.flatMap((row) => {
    const collection = collections.get(row.collectionId);
    if (!collection || row.id === me || !allowed(row) || (field === 'projects' && builtin.has(row.collectionId))) return [];
    const data = JSON.parse(row.data) as RecordData;
    const belongs = field === 'people' ? called.includes(plain(String(data.organisation ?? '').trim()))
      : collection.fields.slice(1).some(({ key, type }) => type === 'text' && called.includes(plain(String(data[key] ?? '').trim())));
    if (!belongs && !linked.has(row.id)) return [];
    return field === 'projects' && finished(collection.fields, data) ? [] : [{ id: row.id, data, points: Number(belongs) + 2 * Number(linked.has(row.id)) }];
  });
  const near = around(store, found.map(({ id }) => id));
  const written = plain(current);
  const lines: Lines = new Map();
  for (const { id, data } of found.sort((a, b) => b.points - a.points || near.get(b.id)!.size - near.get(a.id)!.size)) {
    const title = linkable(store.links.describe(id)?.title ?? '');
    // The organization's own contact is not one of its people.
    if (!title || called.includes(plain(title)) || mentions(written, plain(title)) || lines.has(plain(title))) continue;
    const does = field === 'people' ? linkable(roleLine(String(data.note ?? ''))) : '';
    lines.set(plain(title), { text: `[[${title}]]${does && `, ${does}`}`, record: store.getRecord(id) });
    if (lines.size >= PEOPLE) break;
  }
  return added(store, current, lines);
}
