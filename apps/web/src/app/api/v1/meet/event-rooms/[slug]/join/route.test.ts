import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';

const mocks = vi.hoisted(() => ({ read: vi.fn(), auth: vi.fn() }));
vi.mock('next/server', async () => ({
  ...(await vi.importActual('next/server')),
  connection: async () => {},
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRooms: mocks.read,
}));

import { GET } from './route';

const host = '8ea00000-0000-4000-8000-000000000001';
const attendee = '8ea00000-0000-4000-8000-000000000002';
const outsider = '8ea00000-0000-4000-8000-000000000003';
const meeting = '8ea00000-0000-4000-8000-000000000004';
const room: EventRoomRow = {
  id: '8ea00000-0000-4000-8000-000000000005',
  ws_id: '8ea00000-0000-4000-8000-000000000006',
  slug: 'event-room',
  short_slug: 'event-alias',
  meeting_id: meeting,
  title: 'Event room',
  host_ids: [host],
  co_host_ids: [],
  access_mode: 'signed_in',
  allowlist_user_ids: [attendee],
  waiting_room: true,
  enabled: true,
  recording: false,
  transcription: false,
  mira: false,
  pinned_qr: false,
  default_activities: [],
  capacity: 100,
  archived_at: null,
  deleted_at: null,
  created_at: '2026-11-29',
  updated_at: '2026-11-29',
  created_by: host,
  updated_by: host,
};

function resolve() {
  return GET(
    new NextRequest(
      'https://tuturuuu.com/api/v1/meet/event-rooms/event-room/join'
    ),
    {
      params: Promise.resolve({ slug: 'event-room' }),
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  mocks.read.mockResolvedValue(room);
  mocks.auth.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 401 }),
  });
});

it('resolves public links without exposing administrative data', async () => {
  mocks.read.mockResolvedValue({ ...room, access_mode: 'link' });
  const response = await resolve();
  expect(await response.json()).toEqual({
    slug: 'event-room',
    title: 'Event room',
    meetingId: meeting,
    accessMode: 'link',
    callPath: `/r/${meeting}`,
  });
});

it('requires an authenticated session for signed-in events', async () => {
  expect((await resolve()).status).toBe(401);
  mocks.auth.mockResolvedValue({ ok: true, user: { id: outsider } });
  expect((await resolve()).status).toBe(200);
});

it('uses the verified account for allowlist access', async () => {
  mocks.read.mockResolvedValue({ ...room, access_mode: 'allowlist' });
  mocks.auth.mockResolvedValue({ ok: true, user: { id: outsider } });
  expect((await resolve()).status).toBe(403);
  mocks.auth.mockResolvedValue({ ok: true, user: { id: attendee } });
  expect((await resolve()).status).toBe(200);
});

it('gives distinct errors for archived, disabled, and globally fenced rooms', async () => {
  mocks.read.mockResolvedValue({
    ...room,
    archived_at: '2026-11-29',
    enabled: false,
  });
  expect(await (await resolve()).json()).toEqual({ error: 'room_archived' });
  mocks.read.mockResolvedValue({ ...room, enabled: false });
  expect(await (await resolve()).json()).toEqual({ error: 'room_disabled' });
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', '');
  expect(await (await resolve()).json()).toEqual({ error: 'feature_disabled' });
});
