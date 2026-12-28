import { drafts } from '../chat/drafts';
import type { Store } from '../db/store';
import { BUILTIN_KEYS, type BuiltinChoice, type BuiltinKey, type ChosenBuiltin, type SkillLanguage } from './builtin';

/*
 * Built-in skills have no row that `studio_selections` could point at. What the person chose is kept with
 * the project's settings: which skills are off, and which one a chat uses. The skill's words are never copied.
 */
const OFF = 'studio.builtin.off';
const CHATS = 'studio.builtin.chats';

type Chats = Record<string, ChosenBuiltin>;

function read<T>(store: Store, key: string, empty: T): T {
  try {
    return (JSON.parse(store.getSetting(key) ?? 'null') as T | null) ?? empty;
  } catch {
    return empty;
  }
}

export function builtinOff(store: Store): BuiltinKey[] {
  const saved = read<unknown>(store, OFF, []);
  // A newer version may have saved a skill this one does not have.
  return Array.isArray(saved) ? BUILTIN_KEYS.filter((key) => saved.includes(key)) : [];
}

export function builtinOn(store: Store) {
  const off = builtinOff(store);
  return BUILTIN_KEYS.filter((key) => !off.includes(key));
}

/** What a chat can use now. Letting the model choose needs something to choose from. */
export function builtinChoices(store: Store): BuiltinChoice[] {
  const on = builtinOn(store);
  return on.length > 1 ? ['auto', ...on] : on;
}

function saveChats(store: Store, chats: Chats) {
  store.setSetting(CHATS, Object.keys(chats).length ? JSON.stringify(chats) : null);
}

/** Chats use a skill again only when it is chosen again, as after an edit to one of the person's own. */
export function turnBuiltin(store: Store, key: BuiltinKey, on: boolean) {
  const off = builtinOff(store).filter((item) => item !== key);
  if (!on) off.push(key);
  store.setSetting(OFF, off.length ? JSON.stringify(off) : null);
  const left = builtinChoices(store);
  saveChats(store, Object.fromEntries(Object.entries(read<Chats>(store, CHATS, {})).filter(([, chosen]) => left.includes(chosen.skill))));
  for (const draft of drafts(store).values()) if (draft.builtin && !left.includes(draft.builtin.skill)) draft.builtin = undefined;
}

/** The built-in skill of a chat. A changed scope gives the chat a new revision, which ends the choice. */
export function chosenBuiltin(store: Store, threadId: string) {
  const draft = drafts(store).get(threadId);
  const chosen = draft ? draft.builtin : read<Chats>(store, CHATS, {})[threadId];
  if (!chosen || !builtinChoices(store).includes(chosen.skill)) return undefined;
  const { revision } = draft ?? store.db.query('SELECT revision FROM studio_chats WHERE thread_id = ?').get(threadId) as { revision: string } | null ?? {};
  return chosen.revision === revision ? chosen : undefined;
}

/** Call with the chat's new revision. The choice of an unsent chat stays in memory, like its other choices. */
export function chooseBuiltin(store: Store, threadId: string, skill: BuiltinChoice | undefined, locale: SkillLanguage, revision: string) {
  const chosen = skill && { skill, locale, revision };
  const draft = drafts(store).get(threadId);
  if (draft) draft.builtin = chosen;
  else saveBuiltin(store, threadId, chosen);
}

/** Keeps the choice with a saved chat. Choices of deleted chats leave at the same time. */
export function saveBuiltin(store: Store, threadId: string, chosen: ChosenBuiltin | undefined) {
  const { [threadId]: before, ...chats } = read<Chats>(store, CHATS, {});
  if (!chosen && !before) return;
  if (chosen) chats[threadId] = chosen;
  const saved = new Set((store.db.query('SELECT id FROM chat_threads WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(Object.keys(chats))) as { id: string }[]).map((row) => row.id));
  saveChats(store, Object.fromEntries(Object.entries(chats).filter(([id]) => saved.has(id))));
}
