import type {
  ProjectedArenaTile,
  QuizArenaFullView,
} from '@tuturuuu/realtime/meet/room-quiz-arena';
import type { QuizArenaAction } from '../server/quiz-arena';
import type { QuizArenaClientView } from './quiz-arena-client';

/**
 * Draws the visible part of a Quiz Arena action over a room-confirmed view,
 * without touching the cache. Only state the room would accept is drawn: a
 * pick of an available tile on the board (opened at `now`, in room time),
 * and an answer to the open tile. `seq` stays the confirmed one, so the
 * acting view knows when a read has caught up with the action.
 */
export function optimisticArenaView(
  view: QuizArenaClientView | undefined,
  action: QuizArenaAction,
  now: number
): QuizArenaClientView | undefined {
  if (view?.kind !== 'full') return undefined;
  if (action.action === 'pickTile') return optimisticPick(view, action, now);
  if (action.action === 'answer') return optimisticAnswer(view, action);
  return undefined;
}

function optimisticPick(
  view: QuizArenaFullView,
  action: Extract<QuizArenaAction, { action: 'pickTile' }>,
  now: number
): QuizArenaFullView | undefined {
  const tile = view.tiles.find(({ id }) => id === action.tileId);
  if (!view.canManage || view.meta.phase !== 'board') return undefined;
  if (!tile || tile.status !== 'available') return undefined;
  return {
    ...view,
    meta: {
      ...view.meta,
      phase: 'question',
      activeTileId: tile.id,
      pickedBy: 'host',
      buzzersLocked: false,
    },
    tiles: view.tiles.map((entry) =>
      entry.id === tile.id
        ? { ...entry, status: 'active' as const, openedAt: now }
        : entry
    ),
  };
}

function optimisticAnswer(
  view: QuizArenaFullView,
  action: Extract<QuizArenaAction, { action: 'answer' }>
): QuizArenaFullView | undefined {
  if (view.canManage) return undefined;
  const update = (tile: ProjectedArenaTile): ProjectedArenaTile =>
    tile.id === action.tileId && tile.status === 'active'
      ? {
          ...tile,
          myAnswer: action.answer,
          answerCount: tile.answerCount + (tile.myAnswer ? 0 : 1),
        }
      : tile;
  const tiles = view.tiles.map(update);
  const finalTile = view.finalTile ? update(view.finalTile) : null;
  const changed =
    tiles.some((tile, index) => tile !== view.tiles[index]) ||
    finalTile !== view.finalTile;
  return changed ? { ...view, tiles, finalTile } : undefined;
}

/** An action the acting person sent that the room has not answered yet. */
export type PendingArenaAction = {
  action: QuizArenaAction;
  submittedAt: number;
};

/**
 * The acting person's own view: the room's confirmed view with their own
 * actions drawn on top, oldest first. The query cache only ever holds what
 * the room confirmed, so a refusal needs no rollback, and room state that
 * arrives meanwhile wins: once another manager's pick moves the board on, the
 * pick is no longer drawable and the confirmed view shows through.
 */
export function pendingArenaView(
  view: QuizArenaClientView | undefined,
  drawn: readonly PendingArenaAction[],
  /** How far the room's clock runs ahead of this device. */
  skew = 0
): QuizArenaClientView | undefined {
  return drawn.reduce(
    (shown, { action, submittedAt }) =>
      optimisticArenaView(shown, action, submittedAt + skew) ?? shown,
    view
  );
}
