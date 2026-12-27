import type { Store } from '../db/store';
import type { TextInput } from './types';

/** Chats whose last request is remembered while Lumen runs. */
const CHATS = 200;
const last = new WeakMap<Store, Map<string, string[]>>();
const mark = (text: string) => Bun.hash(text).toString(36);

/**
 * How many messages at the start are the same, byte for byte, as in the last request of this chat to the same model.
 * 0 for the first one, and after a restart. Only a short sum of each message is kept, never its text.
 */
export function sentBefore(store: Store, chat: string, model: string, system: string, messages: TextInput['messages']) {
  const chats = last.get(store) ?? last.set(store, new Map()).get(store)!;
  const before = chats.get(chat);
  const now = [mark(`${model}\n${system}`), ...messages.map(({ role, content }) => mark(`${role}\n${content}`))];
  chats.delete(chat);
  if (chats.size >= CHATS) chats.delete(chats.keys().next().value!);
  chats.set(chat, now);
  let same = 0;
  while (before && same < now.length && before[same] === now[same]) same += 1;
  return Math.max(0, same - 1);
}
