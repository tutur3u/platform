/**
 * Stable codes for a refused Quiz Arena play. The Meet Worker forwards only
 * allowlisted room codes and never the room's message, so these are what
 * lets a player's screen name the reason.
 */
export const QUIZ_ARENA_REFUSAL = {
  alreadyAnswered: 'QUIZ_ARENA_ALREADY_ANSWERED',
  timeUp: 'QUIZ_ARENA_TIME_UP',
  wagerLocked: 'QUIZ_ARENA_WAGER_LOCKED',
  wagerTooHigh: 'QUIZ_ARENA_WAGER_TOO_HIGH',
  wagersClosed: 'QUIZ_ARENA_WAGERS_CLOSED',
  queueFull: 'QUIZ_ARENA_QUEUE_FULL',
  buzzersLocked: 'QUIZ_ARENA_BUZZERS_LOCKED',
  notYourTurn: 'QUIZ_ARENA_NOT_YOUR_TURN',
  playerLimit: 'QUIZ_ARENA_PLAYER_LIMIT',
  wagerFirst: 'QUIZ_ARENA_WAGER_FIRST',
  tileClosed: 'QUIZ_ARENA_TILE_CLOSED',
  meetingEnded: 'QUIZ_ARENA_MEETING_ENDED',
  storageFull: 'QUIZ_ARENA_STORAGE_FULL',
} as const;

export type QuizArenaRefusalCode =
  (typeof QUIZ_ARENA_REFUSAL)[keyof typeof QUIZ_ARENA_REFUSAL];

export const QUIZ_ARENA_REFUSAL_CODES: readonly QuizArenaRefusalCode[] =
  Object.values(QUIZ_ARENA_REFUSAL);
