import { ownWords } from '../chat-tags/names';
import { isCopy } from '../chat/copy';
import type { Store, StoredRecord } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { REPEAT } from '../domain/repeat';
import { finished } from '../guidance/facts';
import { dayOf } from '../ui/lib/dates';
import { CONTACTS } from '../mind/types';
import { isOffered } from '../questions/behind';
import { excerpt, line } from '../review/records';
import { connected, linkedByHand, recordDate } from './connected';
import { reaches, withoutContactDetails } from './contact-details';
import { type Known, namedIn, Organizations } from './organizations';
import { type FillOptions, isOwn, type ModelField, MODEL_FIELDS, NEVER_READ, ORGANIZATIONS, type Source } from './types';
import { plain } from '../mind/names';

const DAY = 86_400_000;
export const READ = {
  /** Sources in one request, and the most text of each. */
  sources: 12, text: 600, value: 160, title: 120,
  /** For focus: changed at most this long ago, or dated within these days. */
  recent: 30, ahead: 60,
  /** Newest records looked at, and how many of one dataset may come from that list. */
  newest: 400, dataset: 4,
  memories: 8, chats: 8,
  /** Records searched for the name of an organization, the newest first. */
  named: 5_000,
} as const;

/** One thing a model may read. */
export interface Evidence { source: Source; dataset: string; text: string }

/** What each field is about, for finding records close to it in meaning when the workspace has embeddings. */
export const MEANING: Record<'en' | 'vi', Record<(typeof MODEL_FIELDS)[number], string>> = {
  en: {
    about: 'Who I am, what I do and my background', goals: 'What I want to achieve: my goals and plans',
    focus: 'What I am working on now', preferences: 'How I like answers to be written',
  },
  vi: {
    about: 'Tôi là ai, tôi làm gì và kinh nghiệm của tôi', goals: 'Điều tôi muốn đạt được: mục tiêu và kế hoạch của tôi',
    focus: 'Việc tôi đang làm lúc này', preferences: 'Tôi thích câu trả lời được viết thế nào',
  },
};

/** Whether a record may be read for the profile at all. */
export function readable(options: FillOptions) {
  const datasets = new Set([...NEVER_READ, ...options.datasets]);
  const sources = new Set(options.sources);
  return (record: { id: string; collectionId: string }) => !datasets.has(record.collectionId) && !sources.has(record.id);
}

/** The start of a text without ways to reach someone. They are taken out first, so that none is cut in half and stays. */
const readText = (text: string, max: number, names?: readonly string[]) => excerpt(withoutContactDetails(text), max, names);

/** What a record says besides its title. An address and a number stay out in every dataset: no field needs them. */
function said(fields: Field[], record: StoredRecord, names: readonly string[]) {
  const kept = fields.slice(1).filter((field) => field.type !== 'relation' && field.key !== REPEAT.key && !reaches(field) && (record.collectionId !== CONTACTS || field.key === 'organisation' || field.key === 'note'));
  const filled = kept.flatMap((field) => {
    const value = (record.data as RecordData)[field.key];
    if (value === null || value === undefined || value === '' || value === false) return [];
    const text = field.type === 'date' ? String(value) : field.type === 'longtext' ? readText(String(value), READ.text, names) : readText(String(value), READ.value);
    return text ? [{ field, text }] : [];
  });
  return filled.sort((a, b) => Number(a.field.type === 'longtext') - Number(b.field.type === 'longtext'))
    .map(({ field, text }) => field.type === 'longtext' ? text : `${line(withoutContactDetails(field.label), 40)}: ${text}`)
    .join('. ').slice(0, READ.text);
}

export function sourceOf(store: Store, record: StoredRecord): Source | null {
  const found = store.links.describe(record.id);
  return found && { key: record.id, kind: 'record', title: found.title, date: recordDate(store, record.collectionId, record.data, record.updatedAt), record: found };
}

/** One organization with every name it goes by, among all of the person's, whose longer names can have its name in them. */
export interface About { id: string; names: readonly string[]; known: Known }

interface Input {
  store: Store; field: ModelField; options: FillOptions; now: number;
  /** The person's contact, and everything that stands for them. */
  me: string | null; roots: readonly string[];
  /** Records close to what the field is about, the closest first. */
  near: readonly string[];
  /** The organization the field is about, with every name it goes by. Absent for the person's own profile. */
  organization?: About;
}

/**
 * The few things a model reads to draft one field: the person's own contact, what is linked to them, what is close
 * in meaning, and what changed last, taking turns. Which of it matters is for the model to say.
 */
export function evidenceFor(input: Input): Evidence[] {
  const { store, field, options, me } = input;
  if (input.organization) return aboutOrganization(input, input.organization);
  const own = me && readable(options)({ id: me, collectionId: CONTACTS }) ? records(input, [me]) : [];
  // Only what the person told Lumen says how they like answers. A web page or a file could otherwise set that for them.
  if (field === 'preferences') return [...own, ...memories(input), ...chats(input)].slice(0, READ.sources);
  const linked = records(input, connected(store, input.roots, input.now).map(({ record }) => record.id));
  const near = records(input, input.near);
  const latest = records(input, newest(input));
  const rest = turns([linked, near, latest, [...memories(input)], chats(input)]);
  return [...own, ...rest].filter((item, index, all) => all.findIndex(({ source }) => source.key === item.source.key) === index).slice(0, READ.sources);
}

/**
 * For an organization only what is linked to it or has one of its names in it, so nothing said about another one gets in.
 * How to write for it comes from what the person linked to it or told Lumen, never from a text that only names it.
 */
function aboutOrganization(input: Input, organization: About): Evidence[] {
  const { store, field, now } = input;
  const { id } = organization;
  const around = connected(store, [id], now).map(({ record }) => record.id);
  const mine = field === 'preferences' ? linkedByHand(store, id) : null;
  const linked = records(input, mine ? around.filter((item) => mine.has(item)) : around);
  const told = [memories(input), chats(input)];
  const lists = field === 'preferences' ? [linked, ...told] : [linked, records(input, naming(input, organization)), ...told];
  return turns(lists).filter((item, index, all) => all.findIndex(({ source }) => source.key === item.source.key) === index).slice(0, READ.sources);
}

/** Records that name an organization in their text, the newest first. */
function naming({ store, options }: Input, organization: About) {
  const allowed = readable(options);
  const collections = new Map(store.listCollections().map((item) => [item.id, item.fields]));
  const rows = store.db.query(`SELECT id, collection_id AS collectionId, data FROM records WHERE deleted = 0 AND synthetic = 0 AND collection_id != ?
    ORDER BY updated_at DESC, rowid DESC LIMIT ?`).all(ORGANIZATIONS, READ.named) as { id: string; collectionId: string; data: string }[];
  return rows.filter((row) => {
    const fields = collections.get(row.collectionId);
    if (!fields || !allowed(row)) return false;
    const data = JSON.parse(row.data) as RecordData;
    return fields.some(({ key, type }) => type !== 'relation' && typeof data[key] === 'string' && says(data[key], organization));
  }).map(({ id }) => id);
}
/** Whether a text names an organization, and not only another one with a longer name. */
export const says = (text: string, { id, known }: About) => namedIn(text, known).has(id);

/** One from each list in turn, so none pushes the others out. */
function turns<T>(lists: T[][]) {
  const out: T[] = [];
  for (let index = 0; index < Math.max(...lists.map((list) => list.length)); index += 1) for (const list of lists) if (list[index]) out.push(list[index]!);
  return out;
}

function records({ store, field, options, me, now, organization }: Input, ids: readonly string[]): Evidence[] {
  const allowed = readable(options);
  const collections = new Map(store.listCollections().map((item) => [item.id, item]));
  const foreign = new Set(organization ? [] : new Organizations(store).list().filter((item) => !isOwn(item)).map((item) => item.id));
  const out: Evidence[] = [];
  for (const id of ids) {
    if (out.length >= READ.sources) break;
    const found = store.links.describe(id);
    if (!found || !allowed(found)) continue;
    // Someone else's contact says who they are, not who the person is.
    // The contact of an organization itself says what it is.
    if (found.collectionId === CONTACTS && (organization ? !organization.names.some((name) => plain(name) === plain(found.title)) : id !== me)) continue;
    // What a client wants or does is not what the person does.
    if (found.collectionId === ORGANIZATIONS && (organization || foreign.has(id))) continue;
    const record = store.getRecord(id);
    const collection = collections.get(record.collectionId);
    if (!collection || record.synthetic) continue;
    if (field !== 'about' && field !== 'role' && id !== me && finished(collection.fields, record.data)) continue;
    const source = sourceOf(store, record);
    if (!source || (field === 'focus' && !recent(source.date, now))) continue;
    out.push({ source, dataset: line(collection.name, 60), text: said(collection.fields, record, organization?.names ?? []) });
  }
  return out;
}

function recent(date: Source['date'], now: number) {
  const time = typeof date === 'number' ? date : dayOf(date);
  return time !== null && time >= now - READ.recent * DAY && time <= now + READ.ahead * DAY;
}

/** The records changed last, a few of each dataset, so one import does not fill the list. */
function newest({ store, options, now, field }: Input) {
  const allowed = readable(options);
  const rows = store.db.query(`SELECT r.id, r.collection_id AS collectionId FROM records r JOIN collections c ON c.id = r.collection_id
    WHERE r.deleted = 0 AND c.deleted = 0 AND r.synthetic = 0 AND r.collection_id != ? AND r.updated_at >= ? ORDER BY r.updated_at DESC, r.rowid DESC LIMIT ?`)
    .all(CONTACTS, field === 'focus' ? now - READ.recent * DAY : 0, READ.newest) as { id: string; collectionId: string }[];
  const count = new Map<string, number>();
  return rows.filter((row) => {
    const n = count.get(row.collectionId) ?? 0;
    if (!allowed(row) || n >= READ.dataset) return false;
    count.set(row.collectionId, n + 1);
    return true;
  }).map(({ id }) => id);
}

/** Saved memories. One that another program wrote last is not the person speaking. */
function memories({ store, field, options, now, organization }: Input): Evidence[] {
  const left = new Set(options.sources);
  const rows = store.db.query(`SELECT id, title, body, updated_at AS at FROM studio_entries
    WHERE kind = 'memory' AND coalesce(edited_by, origin) != 'mcp' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 100`)
    .all(field === 'focus' ? now - READ.recent * DAY : 0) as { id: string; title: string; body: string; at: number }[];
  return rows.filter(({ id, title, body }) => !left.has(`memory:${id}`) && (!organization || says(`${title}\n${body}`, organization))).slice(0, READ.memories).map(({ id, title, body, at }) => (
    { source: { key: `memory:${id}`, kind: 'memory', title, date: at }, dataset: 'saved memory', text: readText(body, READ.text, organization?.names) }));
}

/**
 * What the person asked, one entry per chat, and only with their permission. Answers, chats about chosen records, questions that
 * Lumen offered and what was copied from another chat stay out. So do the words of a card that was answered and the names of
 * tagged items: they were for the model of that chat, and can come from a chat or a record that this one must not read.
 */
function chats({ store, field, options, now, organization }: Input): Evidence[] {
  if (!options.chats) return [];
  const left = new Set(options.sources);
  const rows = store.db.query(`SELECT t.id, t.title, max(c.created_at) AS at, json_group_array(json_array(c.question, c.activity)) AS questions FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id
    WHERE c.receipt_for IS NULL AND c.question != '' AND NOT ${isCopy('c')} AND NOT ${isOffered('c')} AND json_extract(t.scope, '$.kind') = 'all' AND c.created_at >= ?
    GROUP BY t.id ORDER BY at DESC LIMIT 60`).all(field === 'focus' ? now - READ.recent * DAY : 0) as { id: string; title: string; at: number; questions: string }[];
  return rows.filter(({ id }) => !left.has(`chat:${id}`)).flatMap(({ id, title, at, questions }) => {
    const asked: string[] = [];
    for (const [question, activity] of (JSON.parse(questions) as [string, string | null][]).reverse()) {
      const own = ownWords(store, question, activity).trim();
      // Of a chat about several things, only what names the organization is about it. A sign for a name says nothing by itself.
      if (/[\p{L}\p{N}]/u.test(own) && (!organization || says(own, organization))) asked.unshift(own);
      if (asked.length === 4) break;
    }
    return asked.length ? [{ source: { key: `chat:${id}`, kind: 'chat' as const, title, date: at }, dataset: 'questions asked in a chat',
      text: asked.map((question) => readText(question, READ.value, organization?.names)).join(' / ') }] : [];
  }).slice(0, READ.chats);
}
