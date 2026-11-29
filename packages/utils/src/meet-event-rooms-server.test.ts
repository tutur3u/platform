import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { lookup, marker } = vi.hoisted(() => ({
  lookup: vi.fn(),
  marker: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      rpc: () => ({ abortSignal: lookup }),
    }),
    from: () => ({
      select: () => ({
        eq: () => ({ abortSignal: () => ({ maybeSingle: marker }) }),
      }),
    }),
  }),
}));

import { readMeetEventRoomForCall } from './meet-event-rooms-server';

const meetingId = '8ea00000-0000-4000-8000-000000000001';
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
  lookup.mockResolvedValue({ error: { code: 'PGRST202' } });
});
afterEach(() => vi.unstubAllEnvs());

it('preserves ordinary calls before the default-off deployment has applied the migration', async () => {
  marker.mockResolvedValue({ error: { code: '42703' } });
  await expect(readMeetEventRoomForCall(meetingId)).resolves.toBeNull();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
    'lookup unavailable'
  );
});

it('denies fallback for an existing event even if the REST policy cache is stale', async () => {
  marker.mockResolvedValue({ error: null, data: { is_event_room: true } });
  await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
    'lookup unavailable'
  );
  marker.mockResolvedValue({ error: null, data: { is_event_room: false } });
  await expect(readMeetEventRoomForCall(meetingId)).resolves.toBeNull();
});

it('denies a policy transport failure without treating it as a missing migration', async () => {
  lookup.mockResolvedValue({ error: { code: '57014' } });
  await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
    'lookup unavailable'
  );
  expect(marker).not.toHaveBeenCalled();
});
