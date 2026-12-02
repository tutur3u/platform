'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  notifyQuizArenaMutation,
  quizArenaKey,
  sendQuizArenaAction,
  type useCallQuizArena,
} from '../../lib/quiz-arena-client';
import { useActivityStop } from '../../stage-layout/activity-stop';

type ArenaView = ReturnType<typeof useCallQuizArena>['data'];

/** The question a stop would reveal, and the game it belongs to. */
export function quizArenaStopTarget(view: ArenaView) {
  if (view?.kind !== 'full' || !view.canManage) return null;
  const { phase, activeTileId } = view.meta;
  const tileId =
    phase === 'question'
      ? activeTileId
      : phase === 'final_answer' && view.finalTile?.status === 'active'
        ? view.finalTile.id
        : null;
  return tileId ? { tileId, expectedEpoch: view.epoch } : null;
}

/**
 * Offers "Stop and close for everyone" while a question takes answers. The
 * stop reveals that question, which ends answering (and, for the final one,
 * the game). It names the game on screen: the room refuses it once a reset
 * has started another, so a stale screen cannot end the new game, and the
 * refusal keeps the activity open.
 */
export function useQuizArenaStop(
  meetingId: string,
  accountId: string,
  query: ReturnType<typeof useCallQuizArena>
) {
  const client = useQueryClient();
  const target = quizArenaStopTarget(query.data);
  useActivityStop(!!target, async () => {
    if (!target) return;
    await sendQuizArenaAction(meetingId, { action: 'revealTile', ...target });
    notifyQuizArenaMutation(meetingId);
    await client.invalidateQueries({
      queryKey: quizArenaKey(meetingId, accountId),
    });
  });
}
