import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  one: vi.fn(),
  eq: vi.fn(),
  retained: vi.fn(async () => null as unknown),
}));
vi.mock(
  '@/lib/calendar/google-color-operations/retained-generation-request-access',
  () => ({ getCalendarRetainedGeneration: mocks.retained })
);
vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: mocks.authorize,
}));

import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';
import { authorizeLegacySync } from './legacy-sync-access';

const eventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const request = new Request('https://calendar.example.com/sync');
const query = { eq: mocks.eq, maybeSingle: mocks.one };
const client = {
  from: () => ({ select: () => query }),
} as unknown as TypedSupabaseClient;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.eq.mockReturnValue(query);
  mocks.one.mockResolvedValue({
    data: {
      id: eventId,
      ws_id: 'trusted-workspace',
      google_event_id: 'remote',
    },
    error: null,
  });
  mocks.authorize.mockResolvedValue({
    wsId: 'trusted-workspace',
    userId: 'actor',
  });
});
it('derives workspace from an RLS-visible local event instead of accepting an override', async () => {
  const result = await authorizeLegacySync(request, client, {
    eventId,
    googleEventId: 'remote',
    wsId: 'foreign',
  });
  expect(result).toMatchObject({
    wsId: 'trusted-workspace',
    event: { id: eventId },
  });
  expect(mocks.authorize).toHaveBeenCalledWith(request, 'trusted-workspace');
});
it('rejects a mismatched remote identifier', async () => {
  const result = await authorizeLegacySync(request, client, {
    eventId,
    googleEventId: 'other',
  });
  expect('error' in result && result.error.status).toBe(409);
  expect(mocks.retained).not.toHaveBeenCalled();
});
describe('an event of a Google calendar', () => {
  const connected = (is_enabled: boolean, personal = false) => {
    mocks.one.mockResolvedValue({
      data: {
        id: eventId,
        ws_id: 'trusted-workspace',
        google_event_id: 'remote',
        provider: 'google',
        external_calendar_id: 'team',
        google_calendar_id: null,
        scheduling_metadata: null,
      },
      error: null,
    });
    const { client: sbAdmin } = fakeSupabase({
      workspaces: [{ id: 'trusted-workspace', personal }],
      calendar_connections: [
        {
          ws_id: 'trusted-workspace',
          provider: 'google',
          calendar_id: 'team',
          is_enabled,
        },
      ],
    });
    const access = { sbAdmin, wsId: 'trusted-workspace', userId: 'actor' };
    mocks.authorize.mockResolvedValue(access);
    return access;
  };
  const answer = async (
    input: Parameters<typeof authorizeLegacySync>[2],
    recoverable = false
  ) => {
    const result = await authorizeLegacySync(request, client, input, {
      recoverable,
    });
    return 'error' in result
      ? { status: result.error.status, body: await result.error.json() }
      : result.event?.id;
  };

  it('is found while the workspace shows that calendar', async () => {
    connected(true);
    await expect(answer({ eventId })).resolves.toBe(eventId);
    connected(false, true);
    await expect(answer({ eventId })).resolves.toBe(eventId);
  });
  it.each([
    ['by its id', { eventId }],
    ['by its Google id', { googleEventId: 'remote' }],
    ['by both', { eventId, googleEventId: 'remote' }],
    ['with another Google id', { eventId, googleEventId: 'other' }],
  ])('answers like a missing one otherwise, %s', async (_, input) => {
    connected(false);
    mocks.retained.mockResolvedValue({ pending: true });
    const hidden = [await answer(input), await answer(input, true)];
    mocks.one.mockResolvedValue({ data: null, error: null });
    const missing = await answer(input);

    expect(missing).toMatchObject({ status: 404 });
    expect(hidden).toEqual([missing, missing]);
    mocks.retained.mockResolvedValue(null);
  });
  it('is refused when the connections cannot be read', async () => {
    const access = connected(true);
    access.sbAdmin.from = () => {
      throw new Error('private diagnostic');
    };
    await expect(answer({ eventId })).resolves.toEqual({
      status: 503,
      body: { error: 'Failed to read calendar connections' },
    });
  });
});
it('rejects an ambiguous remote-only lookup before provider dispatch', async () => {
  mocks.one.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
  const result = await authorizeLegacySync(request, client, {
    googleEventId: 'remote',
  });
  expect('error' in result && result.error.status).toBe(404);
  expect(mocks.authorize).not.toHaveBeenCalled();
});
it('requires explicit authorized workspace when no local event exists', async () => {
  const missing = await authorizeLegacySync(request, client, {});
  expect('error' in missing && missing.error.status).toBe(400);
  await authorizeLegacySync(request, client, { wsId: 'personal' });
  expect(mocks.authorize).toHaveBeenCalledWith(request, 'personal');
});

it('routes retained events into recoverable writes while direct legacy writes stay blocked', async () => {
  mocks.retained.mockResolvedValue({
    generation: '1',
    phase: 'applied',
    pending: false,
  });
  const blocked = await authorizeLegacySync(request, client, { eventId });
  expect('error' in blocked && blocked.error.status).toBe(409);
  const recovered = await authorizeLegacySync(
    request,
    client,
    { eventId },
    { recoverable: true }
  );
  expect(recovered).toMatchObject({ event: { id: eventId } });
  expect(mocks.authorize).toHaveBeenCalledTimes(2);
  expect(mocks.retained).toHaveBeenCalledTimes(1);
});
