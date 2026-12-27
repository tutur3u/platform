import { createHash } from 'node:crypto';
import type { ChatScope, ChatTurn } from '../chat/types';
import { pageSchema } from '../chat-page/schema';
import type { Store } from '../db/store';
import type { Given } from '../chat/given';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { tagsSchema } from './schema';
import type { SentTag, TagNote, TagUsed } from './sent';

const TYPES: readonly unknown[] = ['record', 'dataset', 'chat'];
const NAME = 160;
/** What was kept, as far as it can be read. A damaged note must not keep a chat from opening or a record from being deleted. */
export function notesOf(activity: unknown): TagNote[] {
  const tags = (activity as { tags?: unknown } | null | undefined)?.tags;
  return Array.isArray(tags) ? tags.filter((tag): tag is TagNote => Boolean(tag) && typeof tag === 'object' && TYPES.includes((tag as TagNote).type)) : [];
}
/** What the chat was opened about, by "Chat about this". It is kept as the page of its question. Of one that was deleted for good nothing is left but that. */
function openedAbout(activity: unknown): TagNote[] {
  const page = (activity as { page?: { tagged?: unknown; asked?: unknown } } | null | undefined)?.page;
  if (page?.tagged !== true) return [];
  const asked = pageSchema.safeParse(page.asked).data;
  const ids = asked?.kind === 'record' ? [asked.id] : asked?.kind === 'selected' ? asked.ids : [];
  return ids.length ? ids.map((id) => ({ type: 'record', id })) : [{ type: 'record' }];
}
const idsOf = (list: unknown) => Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;

/** Stands for what a chat is limited to. Nothing can be read from it, so no id of a record is kept this way. */
export const limitsOf = (scope: ChatScope | undefined) => scope && scope.kind !== 'all'
  ? createHash('sha256').update(JSON.stringify([scope.kind, ...[...scope.ids].sort()])).digest('hex').slice(0, 16) : undefined;

/** Whether a tag still counts outside of these limits: only one that was outside of the very same when it was sent. */
export const counts = ({ outside }: TagNote, limits: string | undefined) => limits !== undefined && outside?.limits === limits;
/** The records of one tag. */
export const recordsOf = (tag: TagNote) => tag.type === 'record' ? idsOf([tag.id]) : tag.type === 'dataset' ? idsOf(tag.records) : [];

/** What this chat may read outside of its limits because a person tagged it there: the records, and the datasets they were sent from. */
export function taggedOutside(turns: readonly Pick<ChatTurn, 'activity'>[], scope: ChatScope | undefined) {
  const limits = limitsOf(scope);
  const notes = turns.flatMap(({ activity }) => notesOf(activity)).filter((tag) => counts(tag, limits));
  return { limits, records: new Set(notes.flatMap(recordsOf)), datasets: new Set(notes.flatMap(datasetsOf)) };
}
export const datasetsOf = ({ type, id, outside }: TagNote) => outside ? idsOf([type === 'dataset' ? id : outside.dataset]) : [];

/** Whether an item is part of what a chat is about now. Another chat never is part of a limited one. */
function within(store: Store, scope: ChatScope, { type, id }: Pick<TagNote, 'type' | 'id'>) {
  if (scope.kind === 'all') return true;
  if (type === 'dataset') return scope.kind === 'collections' && scope.ids.includes(id ?? '');
  return type === 'record' && scope.ids.includes((scope.kind === 'records' ? id : store.links.describe(id ?? '')?.collectionId) ?? '');
}
/** Whether a tag of an earlier question ended: it is there, outside of the limits, and does not count there. */
const ended = (store: Store, scope: ChatScope, tag: TagNote) => typeof tag.id === 'string' && !counts(tag, limitsOf(scope))
  && !within(store, scope, tag) && named(store, tag).title !== undefined;

/** Nothing from outside of the limits goes along unless the box had said so. An earlier chat never does, which has its own reason. */
export function onlyAsShown(store: Store, scope: ChatScope | undefined, sent: readonly SentTag[] = []) {
  if (scope && sent.some((tag) => tag.type !== 'chat' && !tag.outside && !within(store, scope, tag) && named(store, tag).title !== undefined)) throw new LumenError('chat_tag_limits', 409);
}

/**
 * Whether a message was about nothing but this record, as far as its tags say. A message without tags is too. Something else
 * that was tagged, or that did not go along, can be what the person meant to change.
 */
export const onlyAbout = (activity: unknown, record: string) => [...openedAbout(activity), ...notesOf(activity)].every(({ type, id, left }) => type === 'record' && id === record && left === undefined);

/**
 * Part of limiting a chat to something else, or to nothing. No earlier tag counts outside of the new limits, also when the
 * chat gets its old ones back later. The last message says whether something ended, until the next question is asked.
 */
export function endTags(store: Store, chat: string, scope: ChatScope) {
  const save = store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?');
  const rows = store.db.query(`SELECT id, activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL AND json_valid(activity) ORDER BY seq`).all(chat) as { id: string; activity: string }[];
  let any = false;
  for (const [index, row] of rows.entries()) {
    const { tagsEnded: before, ...activity } = (JSON.parse(row.activity) ?? {}) as { tags?: unknown; given?: Given; tagsEnded?: true };
    const notes = notesOf(activity);
    const tags = notes.map(({ outside: _, ...tag }): TagNote => tag);
    any ||= tags.some((tag) => ended(store, scope, tag));
    const says = any && index === rows.length - 1;
    if (says || before || notes.some(({ outside }) => outside) || activity.given?.limits) save.run(JSON.stringify({ ...activity, ...(activity.given?.limits && { given: { ...activity.given, limits: '' } }), ...(notes.length && { tags }), ...(says && { tagsEnded: true }) }), row.id);
  }
}

/**
 * Whether an answer of a chat can have words of one that is limited to some records: that chat was tagged for it, or before
 * it, or an answer it used rests on one. It then keeps those limits, so it goes to no other chat by itself.
 */
export function limitedAnswers(store: Store) {
  const kindOf = store.db.query("SELECT json_extract(scope, '$.kind') AS kind FROM chat_threads WHERE id = ?");
  const turnsOf = store.db.query('SELECT id, activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq');
  const limited = (chat: string) => { const row = kindOf.get(chat) as { kind: string } | null; return row !== null && row.kind !== 'all'; };
  const known = new Map<string, boolean>();
  /** The answers before it count too, as the model had them in front of it. */
  const rests = (chat: string, turn: string): boolean => {
    const key = `${chat} ${turn}`;
    if (known.has(key)) return known.get(key)!;
    // Only a damaged note can lead back to an answer that is still looked at.
    known.set(key, true);
    let found = false;
    for (const row of turnsOf.all(chat) as { id: string; activity: string | null }[]) {
      let activity: { recalled?: { chats?: unknown } } | null | undefined;
      try { activity = JSON.parse(row.activity ?? 'null') as { recalled?: { chats?: unknown } } | null; } catch { found = true; }
      const used = Array.isArray(activity?.recalled?.chats) ? activity.recalled.chats as { chat: string; turn: string }[] : [];
      found ||= notesOf(activity).some((tag) => tag.type === 'chat' && (tag.limited || (typeof tag.id === 'string' && limited(tag.id))))
        || used.some((one) => limited(one.chat) || rests(one.chat, one.turn));
      if (row.id === turn || found) break;
    }
    known.set(key, found);
    return found;
  };
  return { limited, rests };
}

function named(store: Store, { type, id }: Pick<TagNote, 'type' | 'id'>): Pick<TagUsed, 'title' | 'collectionId'> {
  if (typeof id !== 'string') return {};
  if (type === 'record') {
    const record = store.links.describe(id);
    return record ? { title: redactStoredText(record.title.slice(0, NAME)), collectionId: record.collectionId } : {};
  }
  if (type === 'chat') {
    const chat = store.db.query('SELECT title FROM chat_threads WHERE id = ?').get(id) as { title: string } | null;
    return chat ? { title: redactStoredText(chat.title.slice(0, NAME)) } : {};
  }
  try { return { title: store.getCollection(id).name.slice(0, NAME) }; } catch (error) {
    if (error instanceof LumenError && error.code === 'not_found') return {};
    throw error;
  }
}

/** What a question was about and its tags, with the names they have now. One that was deleted since has none. */
export function tagsUsed(store: Store, activity: unknown, scope: ChatScope = { kind: 'all' }): TagUsed[] | undefined {
  const own = notesOf(activity);
  const tags = [...openedAbout(activity), ...own].map((tag): TagUsed => ({
    type: tag.type, ...(typeof tag.id === 'string' ? { id: tag.id } : {}), ...(Array.isArray(tag.at) && tag.at.length === 2 && tag.at.every(Number.isInteger) ? { at: tag.at } : {}),
    ...named(store, tag), ...(tag.type === 'dataset' ? { sent: idsOf(tag.records).length, total: count(tag.total) } : {}),
    ...(tag.part === true ? { part: true as const } : {}), ...(own.includes(tag) && ended(store, scope, tag) ? { ended: true as const } : {}),
  }));
  return tags.length ? tags : undefined;
}

/** Trying a question again uses its tags again, as they are now, and never does without one of them. Other words are a new question, with the tags sent with it. */
export function tagsAgain(store: Store, sent: SentTag[] | undefined, question: string, turn: Pick<ChatTurn, 'question' | 'activity'> | undefined, scope: ChatScope): SentTag[] | undefined {
  if (sent) onlyAsShown(store, scope, sent);
  if (sent || turn?.question !== redactStoredText(question)) return sent;
  const notes = notesOf(turn.activity);
  if (!notes.length) return undefined;
  // The chat was limited since. Only the person can bring it along again, from a box that says so.
  if (notes.some((tag) => ended(store, scope, tag))) throw new LumenError('chat_tag_limits', 409);
  // They are read from the database, so they are checked like anything that is sent. One without its id was deleted for good.
  const stored = tagsSchema.safeParse(notes.map((tag) => ({ type: tag.type, id: tag.id, ...(tag.at ? { at: tag.at } : {}), ...(counts(tag, limitsOf(scope)) ? { outside: true } : {}) })));
  if (!stored.success) throw new LumenError('chat_tag_gone', 409);
  return stored.data;
}

/**
 * Where the words of a tag stand in the question as it is stored. A key in front of them is taken out there, so they move.
 * It has no place when a key stood in the words themselves.
 */
export function storedPlace(question: string, at: SentTag['at']): SentTag['at'] {
  if (!at) return undefined;
  const [stored, words] = [redactStoredText(question), question.slice(...at)];
  const place = (start: number): SentTag['at'] => [start, start + words.length];
  const start = redactStoredText(question.slice(0, at[0])).length;
  if (stored.startsWith(words, start)) return place(start);
  const only = stored.indexOf(words);
  return only >= 0 && only === stored.lastIndexOf(words) ? place(only) : undefined;
}

/** The ids of records that are not there at all: a version of Lumen without tags deleted them for good. */
export function forgetGoneTags(store: Store) {
  const rows = store.db.query("SELECT activity FROM chat_turns WHERE json_valid(activity) AND json_type(activity, '$.tags') = 'array'").all() as { activity: string }[];
  const ids = [...new Set(rows.flatMap(({ activity }) => notesOf(JSON.parse(activity)).flatMap(recordsOf)))];
  if (!ids.length) return;
  const gone = store.db.query('SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT id FROM records)').all(JSON.stringify(ids)) as { id: string }[];
  if (gone.length) forgetTags(store, gone.map(({ id }) => id));
}

/** Part of deleting records for good: takes their ids out of what every question tagged. The tag stays, without anything to open. */
export function forgetTags(store: Store, ids: readonly string[]) {
  const rows = store.db.query(`SELECT id, activity FROM chat_turns WHERE json_valid(activity) AND json_type(activity, '$.tags') = 'array'
    AND EXISTS (SELECT 1 FROM json_each(?) WHERE instr(activity, value))`).all(JSON.stringify(ids)) as { id: string; activity: string }[];
  for (const row of rows) {
    const activity = JSON.parse(row.activity) as object;
    const tags = notesOf(activity).map(({ id, records, ...tag }): TagNote => ({
      ...tag, ...(id === undefined || (tag.type === 'record' && ids.includes(id)) ? {} : { id }), ...(records ? { records: idsOf(records).filter((one) => !ids.includes(one)) } : {}),
    }));
    store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(JSON.stringify({ ...activity, tags }), row.id);
  }
}
