import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { ScenarioSharingRefusedError } from '@tuturuuu/meet-core/scenario/sharing-policy';
import { connection } from 'next/server';
import { z } from 'zod';

type Context = { params: Promise<{ meetingId: string }> };
export async function GET(request: Request, { params }: Context) {
  await connection();
  return handle(request, (await params).meetingId);
}
export async function PATCH(request: Request, { params }: Context) {
  return handle(request, (await params).meetingId);
}
function handle(request: Request, meetingId: string) {
  return roomRoute(request, meetingId, async (access) => {
    const patch =
      request.method === 'PATCH'
        ? z
            .object({ publicLinkPreview: z.boolean() })
            .strict()
            .safeParse(await request.json().catch(() => null))
        : null;
    // A dedicated room has no public details; the host may still turn them off.
    const turnsOff = patch?.success && !patch.data.publicLinkPreview;
    if (access.scenarioRoom && !turnsOff)
      throw new MeetCallAccessError(404, 'Public details are unavailable');
    if (!access.isHost)
      throw new MeetCallAccessError(
        403,
        'Only the host can manage public details'
      );
    if (patch && !patch.success)
      throw new MeetCallAccessError(400, 'Invalid visibility setting');
    const result = await readMeetingRoomPolicy(
      {
        meetingId,
        wsId: access.meeting.ws_id,
        userId: access.user.id,
        isHost: true,
        scenarioSessionMode: access.scenarioSessionMode,
      },
      patch?.success ? patch.data : undefined
    ).catch((error) => {
      if (error instanceof ScenarioSharingRefusedError)
        throw new MeetCallAccessError(error.status, error.message, error.code);
      throw error;
    });
    return {
      publicLinkPreview: result.settings?.publicLinkPreview === true,
      title: access.meeting.name,
    };
  });
}
