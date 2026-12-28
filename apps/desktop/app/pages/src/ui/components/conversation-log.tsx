import { memo, useDeferredValue, useMemo } from 'react';
import type { ChatTurn } from '../../chat/types';
import { askAround } from '../lib/ask-around';
import { ChatAnswer, type TurnActions } from './chat-answer';
import { quotedTurn, splitQuestion, startsSession } from './conversation-text';
import type { PlanTarget } from './plan-actions';

/** Enough to fill a tall window. Earlier messages of a long chat follow right after the first frame. */
const FIRST = 20;

/** The stored messages. They change when a reply is stored, not while one is written or a question is typed. */
export const ConversationLog = memo(function ConversationLog({ turns, until, open, freshTurnId, threadId, actions, planTarget, foldAt, trackViewed, canRetry, busy, saving }: {
  turns: ChatTurn[];
  /** A new reply stands in for this turn and the ones after it. */
  until: number;
  /** Nothing follows the stored messages. */
  open: boolean;
  freshTurnId?: string;
  threadId: string;
  actions: TurnActions;
  planTarget?: PlanTarget;
  foldAt?: number;
  trackViewed: boolean;
  canRetry: boolean;
  busy: boolean;
  /** The chat or where it is answered is being changed. */
  saving: boolean;
}) {
  const from = useDeferredValue(0, Math.max(0, turns.length - FIRST));
  // Every message has buttons that rest during a reply. The sent question comes first; sending twice is refused anyway.
  const resting = useDeferredValue(busy);
  const disabled = resting || saving;
  const quotes = useMemo(() => turns.map((turn, index) => {
    const { quote } = splitQuestion(turn.question);
    return quote ? quotedTurn(turns, index, quote) : undefined;
  }), [turns]);
  return turns.slice(from, until).map((turn, offset) => {
    const index = from + offset;
    return (
      <ChatAnswer key={turn.id} turn={turn} planTarget={disabled ? undefined : planTarget} threadId={threadId} actions={actions}
        {...askAround(turns, turn, resting)} last={open && index === turns.length - 1} fresh={freshTurnId === turn.id}
        showTime={startsSession(turn.createdAt, turns[index - 1]?.createdAt)} quoted={quotes[index]?.id} quotedMine={quotes[index]?.mine}
        foldAt={foldAt} trackViewed={trackViewed} canRetry={canRetry} disabled={disabled} />
    );
  });
});
