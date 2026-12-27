import type { ChatTurn } from '../../chat/types';
import type { OutgoingMessage } from '../components/conversation-pending';
import type { SessionState } from '../components/conversation-session';
import type { WindowItem } from '../window-chat';

/**
 * What the window shows, brought in line with its chat: answers from before, from the Chat page or from another window
 * come in, and ones that are no longer stored go. What was saved here instead of asked keeps its place.
 * Returns the same list while there is nothing to change.
 */
export function withStored(items: WindowItem[], turns: readonly ChatTurn[], { composer, outgoing, reply }: SessionState): WindowItem[] {
  // This window follows its own question itself.
  if (items.some((item) => item.state === 'working' && !item.adopted)) return items;
  const live = outgoing && !(reply && turns.some((turn) => turn.id === reply.id && turn.createdAt === reply.createdAt)) ? outgoing : undefined;
  // A new answer stands in for the one it replaces.
  const until = live?.replace ? turns.findIndex((turn) => turn.id === live.replace) : -1;
  const shown = until < 0 ? turns : turns.slice(0, until);
  const order = new Map(shown.map((turn, index) => [turn.id, index]));
  const kept = items.filter((item) => !item.asked || item.state === 'failed' && !item.adopted
    || (item.state === 'working' ? item.id === live?.id : item.state === 'done' && order.has(item.turnId ?? '')));
  const there = new Set(kept.map((item) => item.turnId));
  const missing = shown.filter((turn) => !there.has(turn.id));
  const result = [...kept];
  for (const turn of missing) {
    const at = order.get(turn.id)!;
    let index = result.findIndex((item) => (order.get(item.turnId ?? '') ?? -1) > at);
    // A question without an answer is the latest there is.
    if (index < 0) for (index = result.length; index > 0 && result[index - 1]!.asked && result[index - 1]!.state !== 'done';) index--;
    result.splice(index, 0, { id: turn.id, text: turn.question, state: 'done', asked: true, turnId: turn.id });
  }
  const ids = new Set(result.map((item) => item.id));
  // The record a question was before goes along, or its words could still be sent once that record is deleted for good. So do its files
  // and what was tagged for it, or it would go out again without them and could be kept as a note. An empty list says that they were taken out.
  // Without what was chosen on a card, the words of that card would count as the person's own.
  const own = ({ record, files, tags, answers }: OutgoingMessage) => ({ record, ...(files?.length ? { files } : {}), ...(tags ? { tags: [...tags] } : {}), ...(answers ? { answers } : {}) });
  for (const message of composer.failures) {
    if (!ids.has(message.id)) result.push({ id: message.id, text: message.question, state: 'failed', asked: true, replace: message.replace, ...own(message) });
  }
  if (live && !ids.has(live.id)) result.push({ id: live.id, text: live.question, state: 'working', asked: true, adopted: true, ...own(live) });
  return result.length === items.length && result.every((item, index) => item === items[index]) ? items : result;
}
