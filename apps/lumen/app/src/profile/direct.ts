import type { Store, StoredRecord } from '../db/store';
import { type RecordData, relationIds } from '../domain/fields';
import { DEFAULT_COLLECTIONS } from '../domain/templates';
import { plainWords } from '../find/match';
import { finished } from '../guidance/facts';
import { CONTACTS, LIBRARY } from '../mind/types';
import { plain } from '../mind/names';
import { line } from '../review/records';
import { around } from './connected';
import { type About, readable, says, sourceOf } from './evidence';
import { isPast, mentions, namesOf, Organizations, partOf } from './organizations';
import { type DataField, type FillOptions, isOwn, ORGANIZATIONS, type Source } from './types';

/** What a field or a line that states someone's role is called. */
const ROLE = new Set(['role', 'roles', 'job title', 'position', 'vai trò', 'chức vụ', 'chức danh', 'vị trí công việc']);
const isRole = (label: string) => ROLE.has(plain(label).replaceAll('_', ' ').trim());
/** A link to the one who leads somebody, which says nothing about what that one does. */
const LEADS = /\b(?:reports? to|reporting|managers?|managed by|boss|supervisors?|supervised by|leads?|leaders?|led by)\b|quản lý|cấp trên|báo cáo|trưởng nhóm|người phụ trách/u;
/** What a field that names an organization is called. */
export const OWNED = new Set(['organisation', 'organization', 'company', 'employer', 'client', 'customer', 'owner', 'agency', 'studio', 'school', 'department',
  'tổ chức', 'công ty', 'cơ quan', 'đơn vị', 'khách hàng', 'chủ đầu tư', 'chủ sở hữu', 'trường', 'phòng ban']);
/** What a dataset of projects, or its first field, is called. */
const PROJECTS = /\bprojects?\b|dự án|đề án/u;
export const PEOPLE = 8;
/** A record linked with more than this many others says little about who works together. */
const HUB = 30;

export interface Direct { text: string; sources: Source[] }

interface Input {
  store: Store; options: FillOptions; me: string; roots: readonly string[]; current: string;
  /** What the person is called, for a second contact of theirs. */
  called: readonly string[];
}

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

const addresses = (data: RecordData) => String(data.email ?? '').toLowerCase().match(/[^\s,;<>()]+@[^\s,;<>()]+/g) ?? [];

/**
 * Whether a contact is the person themselves. They can have more than one, or none that was chosen, so their full name counts
 * too, with or without accents, and so does their address when the names share a word.
 */
function self(store: Store, me: string | null, called: readonly string[]) {
  const names = new Set(called.map(plainWords).filter((name) => name.trim()));
  const mail = new Set(me ? addresses(store.getRecord(me).data) : []);
  const words = new Set([...names].flatMap((name) => name.trim().split(' ')));
  return ({ id, data }: Pick<StoredRecord, 'id' | 'data'>) => {
    const name = plainWords(String(data.name ?? ''));
    return id === me || names.has(name) || (name.trim().split(' ').some((word) => words.has(word)) && addresses(data).some((address) => mail.has(address)));
  };
}

/** Every name a short value holds: one, several in a row, or links. */
function named(value: RecordData[string] | undefined) {
  const text = String(value ?? '').replace(/\[\[([^\]|]*)(?:\|[^\]]*)?\]\]/g, '$1');
  return [text, ...text.split(/[;,\n]/)].map((name) => plain(name).trim()).filter(Boolean);
}

/** The role in each of their organizations, what their contact states, and every record that gives them one. Where they work is no role. */
function role(input: Input): Direct | null {
  const { store, options, me } = input;
  const allowed = readable(options);
  const own = contactWork(store, me);
  const found: Work[] = new Organizations(store).list().filter((item) => isOwn(item) && item.data.my_role && !isPast(item.data) && allowed({ id: item.id, collectionId: ORGANIZATIONS }))
    .map(({ id, name: place, data }) => ({ role: line(String(data.my_role), 120), place: line(place, 120), record: store.getRecord(id) }));
  if (own.role) found.unshift(own);
  found.push(...workRows(input));
  const stated = found.map((item) => ({ text: [item.role, item.place].filter(Boolean).join(', '), record: item.record }));
  return drawn(store, unique(stated).slice(0, 4));
}

/**
 * Contacts linked with the person, or with the same records as them. What a link is called stays out, as it can say
 * something private. People already written down are kept as they are.
 */
function people({ store, options, me, roots, current, called }: Input): Direct | null {
  const allowed = readable(options);
  const isMe = self(store, me, called);
  const place = plain(String(store.getRecord(me).data.organisation ?? '').trim());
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
    // Someone who only has the same name works elsewhere.
    const theirs = plain(String(record.data.organisation ?? '').trim());
    if (record.synthetic || (isMe(record) && (!theirs || !place || theirs === place))) continue;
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
    // "Faculty of Arts, Fernlight" names both. The role is at the part, not at the whole.
    const { organizations } = new Organizations(store).state();
    const parts = organizations.filter(({ id }) => partOf(organizations, id, organization.id));
    const work = [...(own.role ? [own] : []), ...workRows({ ...input, me })].filter(({ place }) => says(place, organization)
      && !parts.some(({ id }) => says(place, { ...organization, id })));
    return drawn(store, unique(work.map((item) => ({ text: item.role, record: item.record }))).slice(0, 3));
  }
  return listed(field, input, called);
}

/** Contacts whose organization field names it, and then projects about it, that no link leads to yet. What only seems to belong there is not among them. */
export function unlinked(input: OrganizationInput): string[] {
  const called = input.organization.names.map(plain);
  const near = around(input.store, [input.organization.id]).get(input.organization.id)!;
  return [...peopleOf(input, called), ...projectsOf(input, called)].flatMap(({ id, named: says }) => says && !near.has(id) ? [id] : []);
}

/** A record of an organization, and how surely it is one. */
interface Theirs { id: string; data: RecordData; points: number; /** Its own fields or title name it. */ named?: boolean }

/** Its people or its projects, the surest and then the most linked first. */
function listed(field: 'people' | 'projects', input: OrganizationInput, called: string[]): Direct | null {
  const { store, current } = input;
  const found = field === 'people' ? peopleOf(input, called) : projectsOf(input, called);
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

type Row = { id: string; collectionId: string; data: RecordData };
/** Live contacts, or everything else, the newest first. */
function rowsOf({ store, options }: OrganizationInput, contacts: boolean): Row[] {
  const allowed = readable(options);
  return (store.db.query(`SELECT id, collection_id AS collectionId, data FROM records WHERE deleted = 0 AND synthetic = 0 AND (collection_id = ?1) = ?2
    ORDER BY updated_at DESC, rowid DESC LIMIT 20000`).all(CONTACTS, contacts ? 1 : 0) as (Omit<Row, 'data'> & { data: string })[])
    .filter(allowed).map((row) => ({ ...row, data: JSON.parse(row.data) as RecordData }));
}

/** Contacts linked to an organization or with its name as theirs, without the person themselves: the profile says who they are. */
function peopleOf(input: OrganizationInput, called: string[]): Theirs[] {
  const { store, me, organization } = input;
  const linked = around(store, [organization.id]).get(organization.id)!;
  const isMe = self(store, me, input.called);
  return rowsOf(input, true).flatMap((row) => {
    const belongs = named(row.data.organisation).some((name) => called.includes(name));
    return (belongs || linked.has(row.id)) && !isMe(row) ? [{ ...row, points: Number(belongs) + 2 * Number(linked.has(row.id)), named: belongs }] : [];
  });
}

/**
 * Work that is linked to an organization or has its name in a field of its own. In a dataset of projects its name in the
 * title counts too, and so does a link to a record called like it or to the people who work there. When no project says
 * whose it is, all of them belong to the only organization the person has, or to the one they chose for this workspace.
 * Work of an organization of theirs can be for a client, so only another one of theirs takes it away.
 */
function projectsOf(input: OrganizationInput, called: string[]): Theirs[] {
  const { store, me, organization } = input;
  const linked = around(store, [organization.id]).get(organization.id)!;
  const builtin = new Set([...DEFAULT_COLLECTIONS.map(({ id }) => id), LIBRARY, ORGANIZATIONS]);
  const collections = new Map(store.listCollections().filter(({ id }) => !builtin.has(id)).map((item) => [item.id, item]));
  const projects = new Set([...collections.values()].filter(({ name, fields }) => PROJECTS.test(plain(name)) || PROJECTS.test(plain(fields[0]!.label))).map(({ id }) => id));
  const isMe = self(store, me, input.called);
  const [found, open]: [Theirs[], (Row & { over: boolean })[]] = [[], []];
  // Whether no project says whose it is. A link from the organization does not, as the others may only not be linked yet.
  let silent = true;
  for (const row of rowsOf(input, false)) {
    const fields = collections.get(row.collectionId)?.fields;
    if (!fields) continue;
    const project = projects.has(row.collectionId);
    const over = finished(fields, row.data);
    const belongs = fields.slice(1).some(({ key, type }) => (type === 'text' || type === 'choice') && named(row.data[key]).some((name) => called.includes(name)))
      || (project && says(String(row.data[fields[0]!.key] ?? ''), organization));
    if (project && belongs) silent = false;
    if (!belongs && !linked.has(row.id)) { if (project) open.push({ ...row, over }); } else if (!over) {
      found.push({ ...row, points: Number(belongs) + 2 * Number(linked.has(row.id)) + 3 * Number(project), named: project && belongs });
    }
  }
  const { organizations, project: chosen } = new Organizations(store).state();
  const own = organizations.filter(isOwn);
  const mine = own.some(({ id }) => id === organization.id);
  const known = mine ? own.flatMap(({ data }) => namesOf(data).map(plain)) : [];
  const loose: Theirs[] = [];
  for (let start = 0; start < open.length; start += 200) {
    const part = open.slice(start, start + 200);
    const near = around(store, part.map(({ id }) => id));
    for (const row of part) {
      const others = [...near.get(row.id)!].flatMap((id) => {
        const other = store.links.describe(id);
        if (!other || (other.collectionId === CONTACTS && isMe(store.getRecord(id)))) return [];
        return [plain(other.title), ...(other.collectionId === CONTACTS ? named(store.getRecord(id).data.organisation) : [])];
      });
      const theirs = others.some((name) => called.includes(name));
      const elsewhere = others.some((name) => known.includes(name) && !called.includes(name));
      const owned = collections.get(row.collectionId)!.fields.slice(1).some(({ key, label, type }) => type !== 'relation' && (OWNED.has(plain(label)) || OWNED.has(plain(key)))
        && named(row.data[key]).some((name) => !isMe({ id: '', data: { name } })));
      if (theirs || elsewhere || owned) silent = false;
      if (row.over || elsewhere || (owned && !theirs)) continue;
      (theirs ? found : loose).push({ ...row, points: theirs ? 3 : 0 });
    }
  }
  const active = own.filter(({ data }) => !isPast(data));
  const only = chosen === organization.id || (active.length === 1 && active[0]!.id === organization.id);
  return silent && only ? [...found, ...loose] : found;
}
