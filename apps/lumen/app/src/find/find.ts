import { archivedChats } from '../chat/archived';
import type { Store } from '../db/store';
import { isBirthday } from '../domain/birthday';
import { plainText } from '../domain/plain-text';
import type { RecordData } from '../domain/fields';
import { isRepeat } from '../domain/repeat';
import { textInLine } from '../domain/value-lists';
import { around, cut, type Query, rank, readQuery } from './match';

/** `rank` says how well it matches, lowest first. `text` is plain and holds the match when the name does not. */
export interface Found { id: string; title: string; text?: string; rank: number }
export interface FoundChat extends Found { archived?: boolean }
export interface FoundRecord extends Found { collectionId: string }
/** `more` is true when other records match too. */
export interface FindResult { records: FoundRecord[]; more: boolean; chats: FoundChat[] }

const RECORDS = 12;
const CHATS = 12;

interface Match { rank: number; updatedAt: number; id: string }
const best = <T extends Match>(matches: T[]) => matches.sort((a, b) => a.rank - b.rank || b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));

/** Every live record that matches, the best first. */
function matchRecords(store: Store, query: Query) {
  const collections = new Map(store.listCollections().map((collection) => [collection.id, {
    title: collection.fields[0]!.key,
    // A link holds an id, a box only yes or no, and a repeat or birthday a code, so none has words.
    others: collection.fields.slice(1).filter((field) => field.type !== 'relation' && field.type !== 'boolean' && !isRepeat(collection, field) && !isBirthday(collection, field)).map(({ key }) => key),
  }]));
  const rows = store.db.query('SELECT id, collection_id AS collectionId, data, updated_at AS updatedAt FROM records WHERE deleted = 0')
    .all() as { id: string; collectionId: string; data: string; updatedAt: number }[];
  return best(rows.flatMap(({ data, ...row }) => {
    const keys = collections.get(row.collectionId);
    if (!keys) return [];
    const values = JSON.parse(data) as RecordData;
    const title = String(values[keys.title] ?? '');
    const texts = keys.others.flatMap((key) => values[key] === null || values[key] === undefined || values[key] === '' ? [] : [{ key, text: String(values[key]) }]);
    const at = rank(query, title, texts.map(({ text }) => text).join('\n'));
    return at === undefined ? [] : [{ ...row, title, texts, rank: at }];
  }));
}

/** The line under a name: the match, or how the longest text begins. */
function line(texts: string[], query: Query, named: boolean) {
  const plain = texts.filter(Boolean);
  if (!named) for (const text of plain) {
    const found = around(text, query);
    if (found) return { text: found };
  }
  const longest = plain.reduce((a, b) => (b.length > a.length ? b : a), '');
  return longest ? { text: cut(longest) } : {};
}

const NAMED = 4;

function matchChats(store: Store, query: Query): FoundChat[] {
  const archived = archivedChats(store);
  const rows = store.db.query(`
    SELECT t.id, t.title, t.updated_at AS updatedAt, group_concat(c.question, char(10)) AS asked
    FROM chat_threads t LEFT JOIN chat_turns c ON c.thread_id = t.id AND c.receipt_for IS NULL
    WHERE t.pinned = 1 OR c.id IS NOT NULL GROUP BY t.id`)
    .all() as { id: string; title: string; updatedAt: number; asked: string | null }[];
  return best(rows.flatMap((row) => {
    const at = rank(query, row.title, row.asked ?? '');
    return at === undefined ? [] : [{ ...row, rank: at }];
  })).slice(0, CHATS).map(({ id, title, asked, updatedAt, rank: at }) => ({ id, ...(archived.get(id) === updatedAt && { archived: true }), title: plainText(title), rank: at, ...(at < NAMED ? {} : line([plainText(asked ?? '')], query, false)) }));
}

/** Records and chats that hold the words typed, without case or accents. */
export function find(store: Store, typed: string): FindResult {
  const query = readQuery(typed);
  if (!query.words.length) return { records: [], more: false, chats: [] };
  const records = matchRecords(store, query);
  return {
    records: records.slice(0, RECORDS).map(({ id, collectionId, title, texts, rank: at }) => ({ id, collectionId, title: plainText(title), rank: at, ...line(texts.map(({ key, text }) => textInLine(collectionId, key, text)), query, at < NAMED) })),
    more: records.length > RECORDS,
    chats: matchChats(store, query),
  };
}

/** The ids of every record that matches. */
export function findIds(store: Store, typed: string) {
  const query = readQuery(typed);
  return query.words.length ? matchRecords(store, query).map(({ id }) => id) : [];
}
