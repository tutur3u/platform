import { useSyncExternalStore } from 'react';
import { ReplyStart } from './answer-stats';
import { PendingTurn } from './conversation-pending';
import type { ChatSession } from './conversation-session';

/** The reply being written. Only this follows its words, so the rest of the page rests while they arrive. */
export function LiveTurn({ session, foldAt, onJump }: { session: ChatSession; foldAt?: number; onJump?: () => void }) {
  const message = useSyncExternalStore(session.watchReply, session.message);
  return message && <ReplyStart value={session.startedAt}><PendingTurn message={message} foldAt={foldAt} onJump={onJump} /></ReplyStart>;
}
