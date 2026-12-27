import type { Store } from '../db/store';

const ARCHIVED = 'chat.archived';

/**
 * The chats somebody put out of the list: each id with when that chat was last used then. A chat that was used since is
 * back in the list, whoever wrote in it, also an older Lumen, which does not know this row and shows every chat.
 */
export function archivedChats(store: Store): Map<string, number> {
  try {
    const saved = JSON.parse(store.getSetting(ARCHIVED) ?? '{}') as Record<string, unknown> | null;
    return new Map(Object.entries(saved ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
  } catch { return new Map(); }
}

const save = (store: Store, chats: Map<string, number>) => store.setSetting(ARCHIVED, chats.size ? JSON.stringify(Object.fromEntries(chats)) : null);

/** Without a time the chat is back in the list. Run in a transaction. */
export function archiveChat(store: Store, id: string, lastUsed?: number) {
  const chats = archivedChats(store);
  if (lastUsed === undefined) chats.delete(id); else chats.set(id, lastUsed);
  save(store, chats);
  forgetArchived(store);
}

/** Drops the ids of chats that no longer exist or are back in the list. */
export function forgetArchived(store: Store) {
  const all = archivedChats(store);
  if (!all.size) return;
  const used = new Map((store.db.query('SELECT id, updated_at AS at FROM chat_threads').all() as { id: string; at: number }[]).map(({ id, at }) => [id, at]));
  const rest = new Map([...all].filter(([id, at]) => used.get(id) === at));
  if (rest.size < all.size) save(store, rest);
}
