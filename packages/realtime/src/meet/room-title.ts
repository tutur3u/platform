import { z } from 'zod';
import { canRenameMeetRoom } from './permissions';
import { type MeetRealtimeTokenPayload, meetTitleSchema } from './primitives';
import type { MeetRoomSnapshot } from './room';

const titleSetCommand = z.object({
  action: z.literal('room.title.set'),
  title: meetTitleSchema,
});

/**
 * The Meet API announces a stored title to everyone in the live room, so a
 * rename from a meeting list reaches the call as one from the call does. Only
 * the Meet server can send it, for the host or a co-host. The title is not
 * kept in room state: people who join later read it from the meeting.
 */
export function applyRoomTitle(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  input: unknown
) {
  if (
    !input ||
    typeof input !== 'object' ||
    (input as { action?: unknown }).action !== 'room.title.set'
  )
    return null;
  if (!token.scopes.includes('meet:server') || !canRenameMeetRoom(token))
    return { state, body: { error: 'Forbidden' }, status: 403 };
  const parsed = titleSetCommand.safeParse(input);
  if (!parsed.success)
    return { state, body: { error: 'Invalid request' }, status: 400 };
  return {
    state,
    body: { title: parsed.data.title },
    messages: [
      { type: 'room.title.changed' as const, title: parsed.data.title },
    ],
  };
}
