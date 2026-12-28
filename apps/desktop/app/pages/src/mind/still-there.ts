import { givenOf, idsOf, type Recalled } from '../chat/given';
import { recordFor } from '../chat-page/check';
import type { ChatTurn } from '../chat/types';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { recalls } from './recall';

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

/**
 * For an answer that takes several requests: throws right before the next one when something beside its records may not go
 * out again. `chosen` is the text of the memories and the skill of the chat, `turns` the earlier messages that are in it,
 * `recalled` what Lumen added about the person, and `kept` that with all that stands behind it. An answer among those can
 * rest on a record, a memory, a picture or a file that is not in the request by itself. They and the older answers are
 * marked once a fact they give is removed, or a record they had is deleted for good.
 */
export function goesAlong(store: Store, { turns, recalled, kept }: { turns: readonly Pick<ChatTurn, 'id' | 'sources' | 'activity'>[]; recalled?: Recalled; kept?: Recalled }, chosen: () => string): () => void {
  const mark = store.db.query("SELECT CASE WHEN json_valid(activity) THEN json_extract(activity, '$.unread') END AS unread FROM chat_turns WHERE id = ? AND receipt_for IS NULL");
  // Those a person tagged stand only in what is kept, as they go along also while Lumen adds nothing itself.
  const chats = kept?.chats ?? recalled?.chats ?? [];
  const ids = [...turns.map(({ id }) => id), ...chats.map(({ turn }) => turn)];
  const marks = () => JSON.stringify(ids.map((id) => mark.get(id)));
  const all = [kept, ...turns.map(({ activity }) => activity?.recalled)];
  const listed = (list: 'records' | 'about' | 'saved') => all.flatMap((item) => idsOf(item?.[list]));
  const had = turns.flatMap(({ sources, activity }) => [...sources.map(({ id }) => id), ...givenOf(activity)?.records.map(({ id }) => id) ?? [], ...idsOf(givenOf(activity)?.named), ...idsOf(activity?.page?.seen), ...idsOf(activity?.page?.whole)]);
  const there = thereNow(store, { records: [...listed('records'), ...listed('about'), ...had], saved: listed('saved'), chats });
  const [text, marked] = [chosen(), marks()];
  return () => {
    // Turned off, nothing of it leaves any more. What the person chose for this chat has its own switch.
    if (chosen() !== text || (recalled && !recalls(store))) throw new LumenError('chat_studio_stale', 409);
    if (marks() !== marked || ![...there.values()].every((is) => is())) throw new LumenError('record_erased', 409);
  };
}
