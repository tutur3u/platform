import type { ChatThread } from '../../chat/types';
import { showDate } from './dates';

function day(timestamp: number, language: string, now: Date) {
  const value = new Date(timestamp).toDateString();
  if (value === now.toDateString()) return 'today';
  if (value === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return 'yesterday';
  return showDate(timestamp, language);
}

/** The chats as the list shows them: pinned ones on top, then by day. In each group the one used last comes first. */
export function chatGroups(chats: readonly ChatThread[], language: string, now = new Date()) {
  const groups = new Map<string, ChatThread[]>([['pinned', []], ['today', []]]);
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const name = chat.pinned ? 'pinned' : day(chat.updatedAt, language, now);
    const group = groups.get(name);
    if (group) group.push(chat);
    else groups.set(name, [chat]);
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}
