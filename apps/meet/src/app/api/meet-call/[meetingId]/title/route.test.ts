import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  admin: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  result: vi.fn(),
  classRole: vi.fn(),
  roomService: vi.fn(),
  runtime: { app: 'meet' as 'meet' | 'parley' },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({
  get MEETING_APP() {
    return mocks.runtime.app;
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    status = 401;
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: mocks.classRole,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: mocks.roomService,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

import { PATCH } from './route';

const params = Promise.resolve({ meetingId: 'meeting' });
const request = (body: string, origin = 'https://meet.tuturuuu.com') =>
  new Request('https://meet.tuturuuu.com/api/meet-call/meeting/title', {
    method: 'PATCH',
    headers: { origin, 'Content-Type': 'application/json' },
    body,
  });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.runtime.app = 'meet';
  mocks.access.mockResolvedValue({
    user: { id: 'owner' },
    isHost: true,
    canReadWorkspace: true,
    meeting: { id: 'meeting', ws_id: 'ws', name: 'Old name' },
  });
  mocks.classRole.mockResolvedValue({ coHost: false });
  mocks.roomService.mockResolvedValue({ title: 'Renamed' });
  const query = {
    update: mocks.update,
    eq: mocks.eq,
    select: mocks.select,
    maybeSingle: mocks.result,
  };
  for (const fn of [mocks.update, mocks.eq, mocks.select])
    fn.mockReturnValue(query);
  mocks.admin.mockResolvedValue({ from: () => query });
  mocks.result.mockResolvedValue({ data: { name: 'Renamed' }, error: null });
});
it('changes only the name, scoped to the meeting workspace', async () => {
  const response = await PATCH(request('{"name":" Re\\u00adnamed "}'), {
    params,
  });
  expect(response.status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith({ name: 'Renamed' });
  expect(mocks.eq).toHaveBeenCalledWith('id', 'meeting');
  expect(mocks.eq).toHaveBeenCalledWith('ws_id', 'ws');
  expect(mocks.eq).not.toHaveBeenCalledWith('creator_id', expect.anything());
  expect(response.headers.get('cache-control')).toBe('private, no-store');
});
it('announces the stored title to the live room', async () => {
  await PATCH(request('{"name":"Renamed"}'), { params });
  expect(mocks.roomService).toHaveBeenCalledWith(
    expect.objectContaining({ guest: false }),
    { action: 'room.title.set', title: 'Renamed' },
    undefined
  );
});
it('lets a co-host rename and announces as co-host', async () => {
  mocks.access.mockResolvedValue({
    user: { id: 'admin' },
    isHost: false,
    canReadWorkspace: true,
    meeting: { id: 'meeting', ws_id: 'ws', name: 'Old name' },
  });
  mocks.classRole.mockResolvedValue({ coHost: true });
  const response = await PATCH(request('{"name":"Renamed"}'), { params });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ name: 'Renamed' });
  expect(mocks.roomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    { coHost: true }
  );
});
it('keeps the rename when the live room cannot be reached', async () => {
  mocks.roomService.mockRejectedValue(new Error('unreachable'));
  const response = await PATCH(request('{"name":"Renamed"}'), { params });
  expect(response.status).toBe(200);
  // The host also gets the workspace, to retitle the Calendar event.
  expect(await response.json()).toEqual({
    name: 'Renamed',
    wsId: 'ws',
    previousName: 'Old name',
  });
});
it('gives a Parley host no workspace id', async () => {
  mocks.runtime.app = 'parley';
  const response = await PATCH(request('{"name":"Renamed"}'), { params });
  expect(await response.json()).toEqual({ name: 'Renamed' });
});
it('gives an event-room host outside the workspace no workspace id', async () => {
  mocks.access.mockResolvedValue({
    user: { id: 'host' },
    isHost: true,
    canReadWorkspace: false,
    meeting: { id: 'meeting', ws_id: 'ws' },
  });
  const response = await PATCH(request('{"name":"Renamed"}'), { params });
  expect(await response.json()).toEqual({ name: 'Renamed' });
});
it('rejects cross-origin requests before resolving the actor', async () => {
  expect(
    (await PATCH(request('{}', 'https://other.test'), { params })).status
  ).toBe(403);
  expect(mocks.access).not.toHaveBeenCalled();
});
it('denies invited participants even though they can access the call', async () => {
  mocks.access.mockResolvedValue({
    user: { id: 'guest' },
    isHost: false,
    meeting: { id: 'meeting', ws_id: 'ws' },
  });
  expect((await PATCH(request('{"name":"Changed"}'), { params })).status).toBe(
    403
  );
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.roomService).not.toHaveBeenCalled();
});
it.each([
  '{"name":" "}',
  '{"name":" \\u200b "}',
  '{"name":1}',
  '{',
  JSON.stringify({ name: 'x'.repeat(256) }),
])('rejects invalid input %s', async (body) => {
  expect((await PATCH(request(body), { params })).status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});
it('bounds request bytes and handles a concurrently removed meeting', async () => {
  expect((await PATCH(request('x'.repeat(4097)), { params })).status).toBe(413);
  mocks.result.mockResolvedValue({ data: null, error: null });
  expect((await PATCH(request('{"name":"Changed"}'), { params })).status).toBe(
    404
  );
});
