import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  access: vi.fn(),
  enabled: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  google: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@tuturuuu/google', () => ({
  google: { calendar: mocks.google },
  OAuth2Client: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.auth }));
vi.mock('./legacy-sync-access', () => ({ authorizeLegacySync: mocks.access }));
vi.mock('@/lib/calendar/google-color-operations/route-handlers', () => ({
  googleColorOperationModeEnabled: mocks.enabled,
  handleRecoverableGooglePut: mocks.put,
  handleRecoverableGoogleDelete: mocks.remove,
  unsupportedGoogleMutation: () =>
    Response.json(
      { code: 'GOOGLE_MUTATION_RECOVERY_UNAVAILABLE' },
      { status: 409 }
    ),
}));

import { DELETE, POST, PUT } from './sync/route';
import { POST as bulk } from './sync-to-google/route';

const eventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function request(body: unknown) {
  return new Request('https://calendar.example.com/sync', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: 'actor' },
    supabase: { from: mocks.from },
  });
  mocks.access.mockResolvedValue({
    wsId: 'trusted-workspace',
    event: { id: eventId },
  });
  mocks.enabled.mockReturnValue(true);
  mocks.put.mockResolvedValue(Response.json({ id: eventId }));
  mocks.remove.mockResolvedValue(Response.json({ deleted: true }));
});
it('rejects candidate creation before constructing a provider client', async () => {
  expect((await POST(request({ event: { id: eventId } }))).status).toBe(409);
  expect(mocks.google).not.toHaveBeenCalled();
});
it('dispatches update with freshly resolved workspace/local identity and no second local write', async () => {
  const req = request({
    eventId,
    googleCalendarEventId: 'remote',
    eventUpdates: { title: 'Updated' },
  });
  expect((await PUT(req)).status).toBe(200);
  expect(mocks.put).toHaveBeenCalledWith({
    request: req,
    rawWsId: 'trusted-workspace',
    eventId,
    updates: { title: 'Updated' },
  });
  expect(mocks.google).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});
it('dispatches delete without a provider-ID override or local second delete', async () => {
  expect(
    (await DELETE(request({ eventId, googleCalendarEventId: 'remote' }))).status
  ).toBe(200);
  expect(mocks.remove).toHaveBeenCalledWith(
    expect.objectContaining({ rawWsId: 'trusted-workspace', eventId })
  );
  expect(mocks.google).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});
it('returns authorization denial before mutation admission', async () => {
  mocks.access.mockResolvedValue({ error: Response.json({}, { status: 403 }) });
  expect(
    (
      await PUT(
        request({
          eventId,
          googleCalendarEventId: 'remote',
          eventUpdates: { title: 'x' },
        })
      )
    ).status
  ).toBe(403);
  expect(mocks.put).not.toHaveBeenCalled();
});
it('answers that the bulk export is gone without doing any work', async () => {
  const response = bulk();
  expect(response.status).toBe(410);
  expect(await response.json()).toMatchObject({ code: 'GONE' });
  expect(mocks.auth).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
  expect(mocks.google).not.toHaveBeenCalled();
});
