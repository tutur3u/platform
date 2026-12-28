import { recordFor } from '../chat-page/check';
import type { Store } from '../db/store';
import { plainText } from '../domain/plain-text';
import { type Query, rank, readQuery } from '../find/match';
import { LIBRARY } from '../mind/types';

export interface TagFound { id: string; title: string }
export interface TagFoundRecord extends TagFound { collectionId: string }
/** What can be tagged besides datasets, which the page knows already. */
export interface TagSearch { records: TagFoundRecord[]; files: TagFoundRecord[]; people: TagFoundRecord[]; chats: TagFound[] }

const MOST = { records: 6, files: 4, people: 4, chats: 4 } as const;
const TITLE = 160;

interface Row { id: string; title: unknown; updatedAt: number }
/** The best names first, and with nothing typed the latest. */
function best<T extends Row>(rows: T[], query: Query) {
  const newest = (a: T, b: T) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1);
  if (!query.words.length) return rows.sort(newest);
  return rows.flatMap((row) => { const at = rank(query, String(row.title ?? '')); return at === undefined ? [] : [{ row, at }]; })
    .sort((a, b) => a.at - b.at || newest(a.row, b.row)).map(({ row }) => row);
}
const named = (title: unknown) => plainText(String(title ?? '')).slice(0, TITLE);

/** Names that fit what was typed behind an @, without case or accents. It reads names only, and a record goes through the same check as when it is sent. */
export function searchTags(store: Store, typed: string): TagSearch {
  const query = readQuery(typed);
  // Signs alone fit nothing.
  if (typed.trim() && !query.words.length) return { records: [], files: [], people: [], chats: [] };
  const groups = { records: [] as (Row & { collectionId: string })[], files: [] as (Row & { collectionId: string })[], people: [] as (Row & { collectionId: string })[] };
  for (const { id, kind, fields } of store.listCollections()) {
    const group = id === LIBRARY ? 'files' : kind === 'contacts' ? 'people' : 'records';
    const rows = store.db.query(`SELECT id, json_extract(data, ?) AS title, updated_at AS updatedAt FROM records WHERE collection_id = ? AND deleted = 0
      ORDER BY updated_at DESC${query.words.length ? '' : ` LIMIT ${MOST[group] * 4}`}`).all(`$."${fields[0]!.key}"`, id) as Row[];
    for (const row of rows) groups[group].push({ ...row, collectionId: id });
  }
  const found = (group: keyof typeof groups) => {
    const list: TagFoundRecord[] = [];
    for (const { id, title, collectionId } of best(groups[group], query)) {
      if (typeof recordFor(store, id, {}) !== 'string') list.push({ id, title: named(title), collectionId });
      if (list.length >= MOST[group]) break;
    }
    return list;
  };
  const chats = store.db.query(`SELECT id, title, updated_at AS updatedAt FROM chat_threads t
    WHERE EXISTS (SELECT 1 FROM chat_turns WHERE thread_id = t.id AND receipt_for IS NULL) ORDER BY updated_at DESC`).all() as Row[];
  // One more, as the chat it is typed in is not offered.
  return { records: found('records'), files: found('files'), people: found('people'), chats: best(chats, query).slice(0, MOST.chats + 1).map(({ id, title }) => ({ id, title: named(title) })) };
}
