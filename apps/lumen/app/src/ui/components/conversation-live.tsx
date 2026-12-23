import { useSyncExternalStore } from 'react';
import { ReplyStart } from './answer-stats';
import { PendingTurn } from './conversation-pending';
import type { ChatSession } from './conversation-session';

/** The reply being written. Only this follows its words, so the rest of the page rests while they arrive. */
export function LiveTurn({ session, foldAt }: { session: ChatSession; foldAt?: number }) {
  const message = useSyncExternalStore(session.watchReply, session.message);
  return message && <ReplyStart value={session.startedAt}><PendingTurn message={message} foldAt={foldAt} /></ReplyStart>;
}
