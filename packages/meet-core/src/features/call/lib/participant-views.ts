import {
  isPollArchived,
  type ProjectedPoll,
  pollResultsShared,
  pollRevealed,
} from '@tuturuuu/realtime/meet/room-polls';
import type {
  ProjectedArenaTile,
  QuizArenaFullView,
} from '@tuturuuu/realtime/meet/room-quiz-arena';

/**
 * What a participant who has not answered yet sees, derived from a host's
 * view with the same rules the room projects for non-managers. Hosts use it
 * to preview the room; nothing here is sent anywhere.
 */
export function participantPolls(polls: readonly ProjectedPoll[]) {
  return polls.flatMap((poll): ProjectedPoll[] => {
    // Archived polls leave the room's active list.
    if (poll.status === 'draft' || isPollArchived(poll)) return [];
    const closed = pollRevealed(poll);
    const visible = pollResultsShared(poll);
    return [
      {
        ...poll,
        ...('modelAnswer' in poll && !closed ? { modelAnswer: undefined } : {}),
        quizMeta:
          closed || !poll.quizMeta
            ? poll.quizMeta
            : {
                timeLimitSec: poll.quizMeta.timeLimitSec,
                points: poll.quizMeta.points,
              },
        myResponse: null,
        results: visible ? poll.results : null,
        // The room decides which report participants get, and only while
        // results are visible to them.
        analysis: visible ? poll.roomAnalysis : undefined,
        roomAnalysis: undefined,
        analysisCurrent: undefined,
      } as ProjectedPoll,
    ];
  });
}

function participantTile(
  view: QuizArenaFullView,
  tile: ProjectedArenaTile
): ProjectedArenaTile {
  const revealed = tile.status === 'revealed';
  const keyVisible =
    revealed || (view.meta.phase === 'ended' && tile.status !== 'available');
  // A bonus question stays hidden until a wager is in; the preview has none.
  const questionVisible = tile.isFinal
    ? revealed || view.meta.phase === 'final_answer'
    : revealed || (tile.status === 'active' && !tile.isBonusWager);
  const { answers: _answers, ...rest } = tile;
  return {
    ...rest,
    isBonusWager: tile.status === 'available' ? false : tile.isBonusWager,
    question: questionVisible ? tile.question : null,
    reveal: keyVisible ? tile.reveal : null,
    myAnswer: null,
    myWager: null,
    myResult: null,
  };
}

export function participantArenaView(
  view: QuizArenaFullView
): QuizArenaFullView {
  return {
    ...view,
    canManage: false,
    tiles: view.tiles.map((tile) => participantTile(view, tile)),
    finalTile: view.finalTile ? participantTile(view, view.finalTile) : null,
  };
}
