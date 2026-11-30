import { z } from 'zod';
import type { MeetAudioSource } from './audio';

const roomCaptureGrant = z.object({
  sessionId: z.uuid(),
  expiresAt: z.number().finite(),
  participantIds: z.array(z.string()).max(512),
});

export type RoomCaptureGrant = z.infer<typeof roomCaptureGrant>;

export function readRoomCaptureGrant(view: unknown) {
  if (!view || typeof view !== 'object' || !('captureGrant' in view))
    return undefined;
  const parsed = roomCaptureGrant.safeParse(view.captureGrant);
  if (!parsed.success) return undefined;
  return {
    ...parsed.data,
    expiresAt: Math.min(Date.now() + 8_000, parsed.data.expiresAt),
  };
}

export function roomCaptureAllows(
  grant: RoomCaptureGrant | undefined,
  source: Omit<MeetAudioSource, 'stream'>,
  now: number
) {
  return !!(
    grant &&
    grant.expiresAt > now &&
    source.accountId &&
    source.participantId &&
    grant.participantIds.includes(source.participantId)
  );
}
