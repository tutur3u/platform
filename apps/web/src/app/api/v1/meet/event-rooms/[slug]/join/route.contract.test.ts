import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ read: vi.fn(), auth: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRooms: mocks.read,
}));

import { GET } from './route';

const host = '8ea50000-0000-4000-8000-000000000001';
const room: EventRoomRow = {
  id: '8ea50000-0000-4000-8000-000000000002',
  slug: 'contract-event',
  ws_id: '8ea50000-0000-4000-8000-000000000004',
  short_slug: 'contract-event',
  meeting_id: '8ea50000-0000-4000-8000-000000000003',
  title: 'Event',
  host_ids: [host],
  co_host_ids: [],
  access_mode: 'link',
  allowlist_user_ids: [],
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

function resolve(slug = room.slug) {
  return GET(
    new NextRequest(
      `https://tuturuuu.com/api/v1/meet/event-rooms/${slug}/join`
    ),
    { params: Promise.resolve({ slug }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  mocks.read.mockResolvedValue(room);
  mocks.auth.mockResolvedValue({
    ok: false,
    response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  ['room_archived', { enabled: false, archived_at: '2026-11-30' }],
  ['room_disabled', { enabled: false }],
])('blocks public link access with 410 %s', async (error, fields) => {
  mocks.read.mockResolvedValue({
    ...room,
    access_mode: 'allowlist',
    ...fields,
  });
  const response = await resolve();
  expect(response.status).toBe(410);
  expect(await response.json()).toEqual({ error });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(mocks.auth).not.toHaveBeenCalled();
});

it('returns 503 before reading room data when the global switch is off', async () => {
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
  const response = await resolve('admin');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'feature_disabled' });
  expect(mocks.read).not.toHaveBeenCalled();
});

it('returns not_found for an invalid slug before looking up or authenticating the room', async () => {
  const response = await resolve('admin');
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'not_found' });
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.auth).not.toHaveBeenCalled();
});

it.each([
  ['missing', null],
  [
    'deleted and archived',
    {
      ...room,
      archived_at: '2026-11-30',
      deleted_at: '2026-11-30',
      enabled: false,
    },
  ],
])(
  'returns not_found before checking room state or access for a %s room',
  async (_state, lookup) => {
    mocks.read.mockResolvedValue(lookup);
    const response = await resolve();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(mocks.auth).not.toHaveBeenCalled();
  }
);

it('returns unavailable on a failed lookup before checking access', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.read.mockRejectedValue(new Error('Room lookup failed'));
  const response = await resolve();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'unavailable' });
  expect(mocks.auth).not.toHaveBeenCalled();
});

it('requires an account before checking the allowlist for an active room', async () => {
  mocks.read.mockResolvedValue({ ...room, access_mode: 'allowlist' });
  const anonymous = await resolve();
  expect(anonymous.status).toBe(401);
  expect(await anonymous.json()).toEqual({ error: 'sign_in_required' });

  mocks.auth.mockResolvedValue({ ok: true, user: { id: room.ws_id } });
  const outsider = await resolve();
  expect(outsider.status).toBe(403);
  expect(await outsider.json()).toEqual({ error: 'access_denied' });
});
