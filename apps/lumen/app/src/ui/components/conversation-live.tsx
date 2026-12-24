import { useSyncExternalStore } from 'react';
import { ReplyStart } from './answer-stats';
import { PendingTurn } from './conversation-pending';
import type { ChatSession } from './conversation-session';

/** The reply being written. Only this follows its words, so the rest of the page rests while they arrive. */
export function LiveTurn({ session, foldAt, buttons, onJump }: { session: ChatSession; foldAt?: number; buttons: number; onJump?: () => void }) {
  const message = useSyncExternalStore(session.watchReply, session.message);
  const waiting = useSyncExternalStore(session.watchReply, () => session.read().waiting);
  return message && <ReplyStart value={session.startedAt}><PendingTurn message={message} waiting={waiting} foldAt={foldAt} buttons={buttons} onJump={onJump} /></ReplyStart>;
}
