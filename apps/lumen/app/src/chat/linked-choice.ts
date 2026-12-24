import type { Store } from '../db/store';
import { drafts } from './drafts';
import { LINKED_BY_DEFAULT } from './scope-links';
import type { ChatScope } from './types';

/**
 * For which limited chats the person included linked records: by chat, the datasets it was limited to then. It is a setting and
 * not a part of the chat's scope: an older Lumen would drop it from the scope, then find another scope than the page shows, and
 * refuse every question. That one can also change the datasets without knowing of this, so a yes counts only for its own.
 */
const LINKED = 'chat.linked';

/** Undefined when it cannot be read. */
function choices(store: Store): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(store.getSetting(LINKED) ?? '{}') as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch { return undefined; }
}
const save = (store: Store, all: Record<string, unknown>) => store.setSetting(LINKED, Object.keys(all).length ? JSON.stringify(all) : null);
const agreedTo = (scope: ChatScope, datasets: unknown) => scope.kind === 'collections' && Array.isArray(datasets)
  && datasets.length > 0 && new Set(datasets).symmetricDifference(new Set(scope.ids)).size === 0;

/** For several chats at once. Anything but a clear yes for just these datasets keeps linked records out. */
export function linkedChoices(store: Store) {
  const all = choices(store);
  return (id: string, scope: ChatScope) => all !== undefined && (Object.hasOwn(all, id) ? agreedTo(scope, all[id]) : LINKED_BY_DEFAULT);
}

/** Whether linked records go along in this chat now. It only says something for one that is limited to datasets. */
export const linkedOf = (store: Store, id: string) => {
  const draft = drafts(store).get(id);
  if (draft) return draft.thread.linked === true;
  const row = store.db.query('SELECT scope FROM chat_threads WHERE id = ?').get(id) as { scope: string } | null;
  return row !== null && linkedChoices(store)(id, JSON.parse(row.scope) as ChatScope);
};

/** The yes something was sent with, by its number, or null when linked records were out then. */
export type LinkedYes = number | null;
/** How often a yes of each chat has ended since Lumen was started. Only what is on its way asks for it, and nothing is after a restart. */
const ended = new WeakMap<Store, Map<string, number>>();
const endedOf = (store: Store) => ended.get(store) ?? ended.set(store, new Map()).get(store)!;

/** The person leaves linked records out, or the chat gets other datasets. A yes that follows is another one. */
export const endLinked = (store: Store, id: string) => { endedOf(store).set(id, (endedOf(store).get(id) ?? 0) + 1); };
export const linkedYes = (store: Store, id: string): LinkedYes => linkedOf(store, id) ? endedOf(store).get(id) ?? 0 : null;
/** Whether the yes something was sent with still counts. A question can wait long, and one that came or went meanwhile is not its own. */
export const linkedStill = (store: Store, id: string, yes: LinkedYes) => yes !== null && linkedYes(store, id) === yes;

/** Without a choice the chat goes back to how a new one starts. */
export function chooseLinked(store: Store, id: string, scope: ChatScope, linked: boolean | undefined) {
  const { [id]: _, ...rest } = choices(store) ?? {};
  save(store, linked === undefined || scope.kind !== 'collections' ? rest : { ...rest, [id]: linked && scope.ids });
}

/** A chat that starts from another one has its answers, so it goes on with the same choice. */
export function copyLinked(store: Store, from: string, to: string) {
  const all = choices(store);
  if (all && Object.hasOwn(all, from)) save(store, { ...all, [to]: all[from] });
}

/** Drops the choices of chats that are gone, also those an older Lumen deleted. */
export function forgetLinked(store: Store) {
  if (store.getSetting(LINKED) === null) return;
  const all = choices(store) ?? {};
  const chats = new Set((store.db.query('SELECT id FROM chat_threads').all() as { id: string }[]).map(({ id }) => id));
  const rest = Object.fromEntries(Object.entries(all).filter(([id]) => chats.has(id)));
  if (Object.keys(rest).length < Object.keys(all).length || !Object.keys(rest).length) save(store, rest);
}
