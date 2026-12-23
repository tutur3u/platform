import type { Store } from '../db/store';

const ANSWERS = 'repeats.answers';

/** Offers in chats that were used or put away: the chat, a colon and the words of the message the offer is about. */
export function repeatAnswers(store: Store) {
  try {
    const keys = JSON.parse(store.getSetting(ANSWERS) ?? '[]') as string[];
    return Array.isArray(keys) ? keys.filter((key) => typeof key === 'string') : [];
  } catch { return []; }
}

const save = (store: Store, keys: string[]) => store.setSetting(ANSWERS, keys.length ? JSON.stringify(keys.slice(-1_000)) : null);

export function answerRepeats(store: Store, keys: string[], restore = false) {
  const rest = repeatAnswers(store).filter((key) => !keys.includes(key));
  save(store, restore ? rest : [...rest, ...keys]);
}

/**
 * An offer that was used or put away does not come again in a chat started from this one. The words of an offer are out of
 * its message, so only those of the messages that came along are kept with the new chat.
 */
export function copyRepeatAnswers(store: Store, from: string, to: string) {
  const said = (store.db.query('SELECT question FROM chat_turns WHERE thread_id = ?').all(to) as { question: string }[]).map(({ question }) => question.toLocaleLowerCase());
  const keys = repeatAnswers(store).filter((key) => key.startsWith(`${from}:`) && said.some((text) => text.includes(key.slice(from.length + 1))));
  if (keys.length) answerRepeats(store, keys.map((key) => to + key.slice(from.length)));
}

/** Drops the words of chats that no longer exist, and those that name an erased record. */
export function forgetRepeatAnswers(store: Store, named: (text: string) => boolean = () => false) {
  const all = repeatAnswers(store);
  const chats = new Set((store.db.query('SELECT id FROM chat_threads').all() as { id: string }[]).map(({ id }) => id));
  const rest = all.filter((key) => {
    const at = key.indexOf(':');
    return chats.has(key.slice(0, at)) && !named(key.slice(at + 1));
  });
  if (rest.length < all.length || !all.length) save(store, rest);
}
