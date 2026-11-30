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
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  lookup.mockResolvedValue({ error: { code: 'PGRST202' } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each(['false', 'true'])(
  'preserves ordinary calls when the marker column is missing with the flag set to %s',
  async (flag) => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', flag);
    marker.mockResolvedValue({ error: { code: '42703' } });
    await expect(readMeetEventRoomForCall(meetingId)).resolves.toBeNull();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      'Meet event room schema unavailable',
      { code: '42703' }
    );
  }
);

it.each(['PGRST202', '42883', '42703', '42P01'])(
  'allows ordinary calls and keeps marked events closed when the RPC returns %s',
  async (code) => {
    lookup.mockResolvedValue({ error: { code } });
    marker.mockResolvedValue({ error: null, data: { is_event_room: false } });
    await expect(readMeetEventRoomForCall(meetingId)).resolves.toBeNull();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      'Meet event room schema unavailable',
      { code }
    );
    marker.mockResolvedValue({ error: null, data: { is_event_room: true } });
    await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
      'lookup unavailable'
    );
    expect(console.warn).toHaveBeenCalledTimes(1);
  }
);

it('denies a policy transport failure without treating it as a missing migration', async () => {
  lookup.mockResolvedValue({ error: { code: '57014' } });
  await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
    'lookup unavailable'
  );
  expect(marker).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
});

it('fails closed if the marker lookup is denied', async () => {
  marker.mockResolvedValue({ error: { code: '42501' } });
  await expect(readMeetEventRoomForCall(meetingId)).rejects.toThrow(
    'lookup unavailable'
  );
  expect(console.warn).not.toHaveBeenCalled();
});
