import { useSyncExternalStore } from 'react';

let unread: ReadonlySet<string> = new Set();
const onUnread = new Set<() => void>();
/** Chats with a new reply that nobody has read. */
export function setUnread(id: string, news: boolean) {
  if (unread.has(id) === news) return;
  unread = new Set(news ? [...unread, id] : [...unread].filter((other) => other !== id));
  for (const listener of [...onUnread]) listener();
}
export const unreadNow = () => unread;
/** They were deleted, or read in another window. */
export function forgetUnread(chats: Iterable<string>) { for (const id of chats) setUnread(id, false); }
export const useUnread = () => useSyncExternalStore((listener) => { onUnread.add(listener); return () => { onUnread.delete(listener); }; }, unreadNow, unreadNow);
