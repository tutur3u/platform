import {
  createEventRoom,
  eventRoomEnabled,
  eventRoomJoinUrl,
  eventRoomRow,
  type EventRoomRow,
  eventRoomSlug,
  eventRoomWriteFields,
  updateEventRoom,
} from '@tuturuuu/utils/meet-event-room-contract';
import {
  readMeetEventRooms,
  writeMeetEventRoom,
} from '@tuturuuu/utils/meet-event-rooms-server';
import { readRequestContentBody } from '@tuturuuu/utils/request-content-body';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  platformAdminResponse as json,
  withPlatformAdmin,
} from '@/lib/platform-admin-api';

const maxPayloadSize = 8192;
const sessionErrorCodes = new Map([
  [401, 'unauthorized'],
  [413, 'payload_too_large'],
  [429, 'rate_limited'],
]);

export function withEventRoomAdmin<T = unknown>(
  handle: Parameters<typeof withPlatformAdmin<T>>[0]
) {
  const admin = withPlatformAdmin<T>(handle, {
    operation: 'meet_event_rooms',
    permission: 'admin',
    maxPayloadSize,
  });
  return async (...args: Parameters<typeof admin>) => {
    const response = await admin(...args);
    const error = sessionErrorCodes.get(response.status);
    response.headers.set('Cache-Control', 'private, no-store');
    if (!error) return response;

    const headers = new Headers(response.headers);
    headers.delete('Content-Length');
    if (response.status === 429 && !headers.has('Retry-After')) {
      const reset = Number(headers.get('X-RateLimit-Reset'));
      const now = Math.floor(Date.now() / 1000);
      const retryAfter =
        Number.isFinite(reset) && reset > 0
          ? Math.max(1, Math.ceil(reset - now))
          : 60;
      headers.set('Retry-After', String(retryAfter));
    }
    return NextResponse.json({ error }, { status: response.status, headers });
  };
}

function roomResponse(room: EventRoomRow) {
  return {
    id: room.id,
    wsId: room.ws_id,
    slug: room.slug,
    meetingId: room.meeting_id,
    shortSlug: room.short_slug,
    shortUrl: `https://ttr.gg/${room.short_slug}`,
    joinUrl: eventRoomJoinUrl(room.slug),
    title: room.title,
    hostIds: room.host_ids,
    coHostIds: room.co_host_ids,
    accessMode: room.access_mode,
    allowlistUserIds: room.allowlist_user_ids,
    waitingRoom: room.waiting_room,
    recording: room.recording,
    transcription: room.transcription,
    mira: room.mira,
    pinnedQr: room.pinned_qr,
    defaultActivities: room.default_activities,
    capacity: room.capacity,
    enabled: room.enabled,
    archivedAt: room.archived_at,
    createdAt: room.created_at,
    updatedAt: room.updated_at,
    createdBy: room.created_by,
    updatedBy: room.updated_by,
  };
}

export async function listRooms(request: NextRequest) {
  await connection();
  const after = z
    .uuid()
    .nullable()
    .safeParse(request.nextUrl.searchParams.get('after'));
  if (!after.success) return json({ error: 'invalid_input' }, 400);
  const entries = z
    .array(eventRoomRow)
    .max(51)
    .parse(await readMeetEventRooms({ p_after: after.data ?? undefined }));
  const rooms = entries.slice(0, 50).map(roomResponse);
  return json({
    rooms,
    nextCursor: entries.length > 50 ? rooms.at(-1)?.id : null,
  });
}

export async function getRoom(slug: string) {
  await connection();
  if (!eventRoomSlug.safeParse(slug).success)
    return json({ error: 'not_found' }, 404);
  const room = eventRoomRow
    .nullable()
    .parse(await readMeetEventRooms({ p_slug: slug }));
  if (!room || room.deleted_at) return json({ error: 'not_found' }, 404);
  return json({ room: roomResponse(room) });
}

const status = {
  forbidden: 403,
  invalid_input: 400,
  slug_taken: 409,
  alias_conflict: 409,
  alias_not_found: 404,
  not_found: 404,
  room_archived: 409,
};

export async function mutateRoom(
  request: NextRequest,
  actorId: string,
  operation:
    | { action: 'create' }
    | { action: 'update' | 'archive' | 'delete'; slug: string }
) {
  const dryRun = request.nextUrl.searchParams.get('dryRun') === '1';
  let alias: string | undefined;
  let adoptsAlias = false;
  let fields = {};
  const action = operation.action;
  let slug: string;
  if (action === 'create' || action === 'update') {
    if (
      request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
    )
      return json({ error: 'invalid_input' }, 400);
    const body = await readRequestContentBody(request, maxPayloadSize);
    if (body?.kind === 'oversize')
      return json({ error: 'payload_too_large' }, 413);
    if (action === 'create') {
      const input = createEventRoom.safeParse(body?.value);
      if (!input.success) return json({ error: 'invalid_input' }, 400);
      if (!dryRun && !eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED))
        return json({ error: 'feature_disabled' }, 503);
      slug = input.data.slug;
      alias = input.data.shortSlug;
      adoptsAlias = input.data.shortLinkMode === 'adopt';
      fields = {
        ...eventRoomWriteFields(input.data),
        ws_id: input.data.wsId,
      };
    } else {
      const input = updateEventRoom.safeParse(body?.value);
      if (!input.success) return json({ error: 'invalid_input' }, 400);
      if (
        !dryRun &&
        input.data.enabled === true &&
        !eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED)
      )
        return json({ error: 'feature_disabled' }, 503);
      slug = operation.slug;
      fields = eventRoomWriteFields(input.data);
    }
  } else {
    slug = operation.slug;
  }
  if (!eventRoomSlug.safeParse(slug).success)
    return json({ error: 'invalid_input' }, 400);

  const result = await writeMeetEventRoom({
    p_action: action,
    p_actor_id: actorId,
    p_adopt: adoptsAlias,
    p_dry_run: dryRun,
    p_fields: { ...fields, short_slug: alias },
    p_slug: slug,
  });
  if ('error' in result) return json(result, status[result.error]);
  if ('dryRun' in result) return json(result);
  if (action === 'delete')
    return new NextResponse(null, {
      status: 204,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  return json(
    { room: roomResponse(result.room) },
    action === 'create' ? 201 : 200
  );
}
