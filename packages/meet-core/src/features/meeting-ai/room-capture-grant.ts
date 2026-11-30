import { z } from 'zod';
import type { MeetAudioSource } from './audio';

const serverRoomGrant = z.object({
  sessionId: z.uuid(),
  revision: z.number().int().nonnegative(),
  remainingMs: z.number().finite().positive().max(8_000),
  participantIds: z.array(z.string()).max(512),
});
const roomCaptureGrant = serverRoomGrant.omit({ remainingMs: true }).extend({
  deadline: z.number().finite(),
  requestedAt: z.number().finite(),
});

export type RoomCaptureGrant = z.infer<typeof roomCaptureGrant>;

export function stampRoomCaptureResponse<T extends object>(
  view: T,
  requestedAt: number
): T {
  if (!('captureGrant' in view)) return view;
  const parsed = serverRoomGrant.safeParse(view.captureGrant);
  if (!parsed.success) return view;
  const { remainingMs, ...grant } = parsed.data;
  // Add the server's remaining lifetime to request start, so all request
  // latency reduces the local lease and wall-clock skew cannot extend it.
  return {
    ...view,
    roomCaptureLease: {
      ...grant,
      requestedAt,
      deadline: requestedAt + remainingMs,
    },
  };
}

export function readRoomCaptureGrant(
  view: unknown,
  fresh: { requestedAt: number; revision: number }
) {
  if (!view || typeof view !== 'object' || !('roomCaptureLease' in view))
    return undefined;
  const parsed = roomCaptureGrant.safeParse(view.roomCaptureLease);
  if (
    !parsed.success ||
    parsed.data.requestedAt < fresh.requestedAt ||
    parsed.data.revision < fresh.revision ||
    parsed.data.deadline <= performance.now()
  )
    return undefined;
  return parsed.data;
}

export function roomCaptureAllows(
  grant: RoomCaptureGrant | undefined,
  source: Omit<MeetAudioSource, 'stream'>,
  now: number
) {
  return !!(
    grant &&
    grant.deadline > now &&
    source.accountId &&
    source.participantId &&
    grant.participantIds.includes(source.participantId)
  );
}
