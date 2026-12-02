import { describe, expect, it } from 'vitest';
import { quizArenaStopTarget } from './use-quiz-arena-stop';

type View = Parameters<typeof quizArenaStopTarget>[0];
const epoch = '11111111-1111-4111-8111-111111111111';

function full(
  meta: { phase: string; activeTileId: string | null },
  extra: Record<string, unknown> = {}
) {
  return {
    kind: 'full',
    canManage: true,
    epoch,
    seq: 3,
    meta,
    tiles: [],
    finalTile: null,
    players: [],
    teams: [],
    ...extra,
  } as unknown as View;
}

describe('quizArenaStopTarget', () => {
  it('reveals the live board question in the game on screen', () => {
    expect(
      quizArenaStopTarget(full({ phase: 'question', activeTileId: 'tile-1' }))
    ).toEqual({ tileId: 'tile-1', expectedEpoch: epoch });
  });

  it('reveals the final question only while it takes answers', () => {
    const finalTile = { id: 'final', status: 'active' };
    expect(
      quizArenaStopTarget(
        full({ phase: 'final_answer', activeTileId: 'final' }, { finalTile })
      )
    ).toEqual({ tileId: 'final', expectedEpoch: epoch });
    expect(
      quizArenaStopTarget(
        full({ phase: 'final_wager', activeTileId: 'final' }, { finalTile })
      )
    ).toBeNull();
  });

  it('offers nothing on the board, to participants, or before the arena loads', () => {
    expect(
      quizArenaStopTarget(full({ phase: 'board', activeTileId: null }))
    ).toBeNull();
    expect(
      quizArenaStopTarget(
        full(
          { phase: 'question', activeTileId: 'tile-1' },
          { canManage: false }
        )
      )
    ).toBeNull();
    expect(quizArenaStopTarget(undefined)).toBeNull();
  });
});
