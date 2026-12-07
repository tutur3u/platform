import { invalidateMeetGuestHostCache } from '@tuturuuu/utils/meet-guest-host-cache';
import { sanitizeMeetingName } from '@tuturuuu/utils/meeting-name';
import {
  getMeetCallAccess,
  MeetCallAccessError,
} from '@tuturuuu/meet-core/features/call/lib/call-access';
import { resolveMeetClassRole } from '@tuturuuu/meet-core/features/call/server/class-role';
import { callRoomService } from '@tuturuuu/meet-core/features/call/server/room-service';
import { meetTitleSchema } from '@tuturuuu/realtime/meet';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';

const titleSchema = z.object({
  name: z
    .string()
    .max(2048)
    .transform(sanitizeMeetingName)
    .pipe(meetTitleSchema),
});

/**
 * The host and the room's co-hosts may rename a meeting. The stored title is
 * announced to the live room so everyone in the call sees it at once.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return Response.json({ error: 'Invalid origin' }, { status: 403, headers });
  try {
    const { meetingId } = await params;
    const access = await getMeetCallAccess(meetingId, '');
    const { coHost } = await resolveMeetClassRole(access, { required: true });
    if (!access.isHost && !coHost)
      return Response.json(
        { error: 'Permission denied' },
        { status: 403, headers }
      );
    const reader = request.body?.getReader();
    if (!reader)
      return Response.json(
        { error: 'Invalid title' },
        { status: 400, headers }
      );
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return Response.json(
          { error: 'Payload too large' },
          { status: 413, headers }
        );
      }
      chunks.push(new Uint8Array(value));
    }
    let payload: unknown;
    try {
      payload = JSON.parse(await new Blob(chunks).text());
    } catch {
      return Response.json(
        { error: 'Invalid title' },
        { status: 400, headers }
      );
    }
    const parsed = titleSchema.safeParse(payload);
    if (!parsed.success)
      return Response.json(
        { error: 'Invalid title' },
        { status: 400, headers }
      );
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db
      .from('workspace_meetings')
      .update({ name: parsed.data.name })
      .eq('id', meetingId)
      .eq('ws_id', access.meeting.ws_id)
      .select('name')
      .maybeSingle();
    if (error) throw new Error('title_update_failed');
    if (!data)
      return Response.json(
        { error: 'Meeting not found' },
        { status: 404, headers }
      );
    invalidateMeetGuestHostCache(meetingId);
    // The title is stored; a room that cannot be reached now shows it to the
    // people who join next, and the renaming call still announces it itself.
    await callRoomService(
      { ...access, guest: false as const },
      { action: 'room.title.set', title: data.name },
      coHost ? { coHost: true } : undefined
    ).catch(() => undefined);
    // In Meet, a host who is a workspace member also gets the workspace and
    // the name the meeting had, so Meet can save the rename through the
    // workspace meeting route, which retitles the meeting's Calendar events.
    return Response.json(
      MEETING_APP === 'meet' && access.isHost && access.canReadWorkspace
        ? {
            name: data.name,
            wsId: access.meeting.ws_id,
            previousName: access.meeting.name,
          }
        : { name: data.name },
      { headers }
    );
  } catch (error) {
    return Response.json(
      { error: 'Title update failed' },
      {
        status: error instanceof MeetCallAccessError ? error.status : 500,
        headers,
      }
    );
  }
}
