import type { Recalled } from '../chat/given';
import { recordFor } from '../chat-page/check';
import type { Store } from '../db/store';

type Ids = readonly string[];
/** What went along with a question: records, memories and answers from older chats. */
export interface Along extends Pick<Recalled, 'saved' | 'chats'> { records: Ids }

/**
 * Everything of it that is there now, each with the question whether it still is. Ask that right before it is sent, and as
 * long as a model has it. What was gone already, such as a record behind an older answer, is left out.
 */
export function thereNow(store: Store, { records, saved = [], chats = [] }: Along): Map<string, () => boolean> {
  const memory = store.db.query('SELECT 1 FROM studio_entries WHERE id = ?');
  // An answer that was written anew has another id.
  const answer = store.db.query('SELECT 1 FROM chat_turns WHERE id = ? AND thread_id = ? AND receipt_for IS NULL');
  const all = new Map<string, () => boolean>([
    ...records.map((id) => [`record ${id}`, () => typeof recordFor(store, id, {}) === 'object'] as const),
    ...saved.map((id) => [`memory ${id}`, () => memory.get(id) !== null] as const),
    ...chats.map(({ chat, turn }) => [`answer ${chat} ${turn}`, () => answer.get(turn, chat) !== null] as const),
  ]);
  return new Map([...all].filter(([, there]) => there()));
}
