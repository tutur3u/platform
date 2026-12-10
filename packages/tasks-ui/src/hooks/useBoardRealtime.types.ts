import type { createClient } from '@tuturuuu/internal-api/realtime';

export type RealtimeChannel = ReturnType<
  ReturnType<typeof createClient>['channel']
>;

export type BoardRealtimePayload = Record<string, unknown> & {
  __tuturuuuBoardRealtimeEventId?: string;
  __tuturuuuBoardRealtimeOrigin?: string;
};

type BoardRealtimeEnvelope = {
  event: string;
  payload: BoardRealtimePayload;
};

export const BOARD_REALTIME_CHANNEL_PREFIX = 'board-realtime';
export const LOCAL_BROADCAST_CHANNEL_PREFIX = 'tuturuuu:board-realtime';
export const SEEN_REALTIME_EVENT_LIMIT = 500;
/**
 * Board and task-user channels retry with the realtime package's bounded
 * policy (`BOUNDED_RECONNECT`): ten backoff attempts, three slow cycles, then
 * stop; a 401 or a 403 without access stops at once.
 */
export const PRIVATE_TASK_REALTIME_CHANNEL_CONFIG = {
  maxReconnectAttempts: 10,
  slowRetryCycles: 3,
  stopOnAuthRefusal: true,
  config: {
    broadcast: { self: false },
    private: true,
  },
} as const;

export function getBoardRealtimeChannelName(boardId: string) {
  return `${BOARD_REALTIME_CHANNEL_PREFIX}-${boardId}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export function isBoardRealtimeEnvelope(
  value: unknown
): value is BoardRealtimeEnvelope {
  return (
    isRecord(value) &&
    typeof value.event === 'string' &&
    isRecord(value.payload)
  );
}

let fallbackRealtimeClientCounter = 0;

export function createRealtimeClientId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }

  fallbackRealtimeClientCounter += 1;
  return `fallback-${Date.now().toString(36)}-${fallbackRealtimeClientCounter}`;
}
