import type {
  ProjectedArenaTile,
  QuizArenaFullView,
} from '@tuturuuu/realtime/meet/room-quiz-arena';

/**
 * Why a player can or cannot answer the tile on screen. Each state names the
 * one thing the player should do or wait for, so a disabled control always
 * comes with its reason.
 */
export type ArenaAnswerStatus =
  | { kind: 'waiting_host' }
  | { kind: 'wager' }
  | { kind: 'final_waiting' }
  | { kind: 'final_missed' }
  | { kind: 'buzz_in' }
  | { kind: 'buzz_waiting'; position: number }
  | { kind: 'your_turn' }
  | { kind: 'answer_aloud' }
  | { kind: 'buzz_done' }
  | { kind: 'buzz_locked' }
  | { kind: 'answer_now'; team: boolean }
  | { kind: 'answered'; team: boolean }
  | { kind: 'locked' }
  | { kind: 'expired' }
  | { kind: 'closed' };

export function arenaAnswerStatus(
  view: QuizArenaFullView,
  tile: ProjectedArenaTile | undefined,
  selfId: string,
  guest: boolean
): ArenaAnswerStatus | null {
  const { meta } = view;
  if (view.canManage || meta.phase === 'ended') return null;
  if (!tile || (meta.phase === 'board' && tile.status !== 'active'))
    return meta.phase === 'board' ? { kind: 'waiting_host' } : null;
  if (tile.status === 'revealed') return null;
  if (tile.status !== 'active') return { kind: 'closed' };
  if (tile.isFinal && meta.phase === 'final_wager')
    return tile.myWager === null
      ? { kind: 'wager' }
      : { kind: 'final_waiting' };
  // The final's wager window closes when its answers open, and a correct
  // buzz-in answer closes a bonus tile before anyone else's wager matters.
  if (tile.isBonusWager && tile.myWager === null) {
    if (tile.isFinal) return { kind: 'final_missed' };
    const decided =
      meta.answerMode === 'buzz_in' &&
      tile.buzzQueue.some(({ status }) => status === 'correct');
    return decided ? { kind: 'closed' } : { kind: 'wager' };
  }
  const team = meta.playMode === 'teams';
  if (meta.answerMode === 'buzz_in' && !tile.isFinal) {
    const index = tile.buzzQueue.findIndex(({ userId }) => userId === selfId);
    const mine = tile.buzzQueue[index];
    const submitted =
      tile.myAnswer !== null ||
      mine?.status === 'correct' ||
      mine?.status === 'wrong';
    // A correct answer ends the tile: nobody still in line, or buzzing after
    // the host unlocks the buzzers, gets a turn.
    if (tile.buzzQueue.some(({ status }) => status === 'correct'))
      return submitted ? { kind: 'buzz_done' } : { kind: 'closed' };
    // An answer on record ends the turn, including one the room has not
    // confirmed yet, so the player is never asked to answer twice.
    if (mine?.status === 'answering')
      return tile.myAnswer === null
        ? { kind: 'your_turn' }
        : { kind: 'buzz_done' };
    if (mine?.status === 'waiting')
      return {
        kind: 'buzz_waiting',
        position: tile.buzzQueue
          .slice(0, index)
          .filter(
            ({ status }) => status === 'waiting' || status === 'answering'
          ).length,
      };
    if (mine) return { kind: 'buzz_done' };
    return meta.buzzersLocked ? { kind: 'buzz_locked' } : { kind: 'buzz_in' };
  }
  if (tile.myAnswer === null) return { kind: 'answer_now', team };
  return guest ? { kind: 'locked' } : { kind: 'answered', team };
}

/**
 * The status once the tile's countdown has run out: an answer on record is
 * locked in and no typed answer is invited, since the room refuses one after
 * time is up. Buzzing stays open, since the room takes a buzz at any time and
 * the host can judge a spoken answer, so a buzz turn after time is up asks for
 * the answer out loud. A bonus wager on a buzz-in tile stays open for the same
 * reason: the room takes it at any time and it is what lets the player buzz.
 * On any other tile a wager after time is up leads to no answer.
 */
export function expireArenaStatus(
  status: ArenaAnswerStatus | null,
  buzzIn = false
): ArenaAnswerStatus | null {
  if (status?.kind === 'answered') return { kind: 'locked' };
  if (status?.kind === 'your_turn') return { kind: 'answer_aloud' };
  if (status?.kind === 'answer_now') return { kind: 'expired' };
  if (status?.kind === 'wager' && !buzzIn) return { kind: 'expired' };
  return status;
}

/** Whether the status lets the player choose or change an answer. */
export const canAnswerArena = (status: ArenaAnswerStatus | null) =>
  status?.kind === 'answer_now' ||
  status?.kind === 'answered' ||
  status?.kind === 'your_turn';

/** Whether the status lets the player buzz in. */
export const canBuzzArena = (status: ArenaAnswerStatus | null) =>
  status?.kind === 'buzz_in';

const PLAY_ACTIONS = new Set(['answer', 'buzz', 'wager']);

// The room's refusal codes (QUIZ_ARENA_REFUSAL in @tuturuuu/realtime/meet),
// the only reason the Meet API forwards, mapped to their messages.
export const ARENA_REFUSAL_KEYS: Record<string, string> = {
  QUIZ_ARENA_ALREADY_ANSWERED: 'answer_status.already_answered',
  QUIZ_ARENA_TIME_UP: 'answer_status.time_up',
  QUIZ_ARENA_WAGER_LOCKED: 'answer_status.wager_locked',
  QUIZ_ARENA_WAGER_TOO_HIGH: 'answer_status.wager_too_high',
  QUIZ_ARENA_WAGERS_CLOSED: 'answer_status.wagers_closed',
  QUIZ_ARENA_QUEUE_FULL: 'answer_status.queue_full',
  QUIZ_ARENA_BUZZERS_LOCKED: 'answer_status.buzz_locked',
  QUIZ_ARENA_NOT_YOUR_TURN: 'answer_status.not_your_turn',
  QUIZ_ARENA_PLAYER_LIMIT: 'answer_status.player_limit',
  QUIZ_ARENA_WAGER_FIRST: 'answer_status.wager',
  QUIZ_ARENA_TILE_CLOSED: 'answer_status.tile_closed',
  QUIZ_ARENA_MEETING_ENDED: 'answer_status.meeting_ended',
  QUIZ_ARENA_STORAGE_FULL: 'answer_status.storage_full',
};

/**
 * The message key for a refused answer, buzz or wager, or null when the error
 * is not a refused play the room named. A known reason is named whatever its
 * status (an oversized wager is a 400); any other failure gets the generic
 * error, since its cause is unknown here.
 */
export function arenaRefusalKey(
  error: unknown,
  action: string | undefined
): string | null {
  const { code } = (error ?? {}) as { code?: string };
  if (!action || !PLAY_ACTIONS.has(action)) return null;
  return (code && ARENA_REFUSAL_KEYS[code]) || null;
}
