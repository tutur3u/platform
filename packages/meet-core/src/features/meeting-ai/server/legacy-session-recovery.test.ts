import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  record: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('./transcript-fence', () => ({
  readMeetRoomTranscriptSession: mocks.read,
  recordMeetTranscriptSession: mocks.record,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));

import { closeOrphanedLegacySession } from './legacy-session-recovery';

const host = '00000000-0000-4000-8000-0000000000aa';
const cohost = '00000000-0000-4000-8000-0000000000bb';
const meetingId = '00000000-0000-4000-8000-0000000000cc';
const orphan = '00000000-0000-4000-8000-0000000000dd';
const now = Date.parse('2026-12-16T15:00:00Z');

function dbWith(open: Record<string, unknown> | null) {
  const updates: Array<{ value: unknown; filters: unknown[] }> = [];
  const from = vi.fn(() => {
    const filters: unknown[] = [];
    let update: unknown;
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (...args: unknown[]) => (filters.push(['eq', ...args]), chain),
      is: (...args: unknown[]) => {
        filters.push(['is', ...args]);
        if (update !== undefined) {
          updates.push({ value: update, filters });
          return Promise.resolve({ error: null });
        }
        return chain;
      },
      maybeSingle: async () => ({ data: open, error: null }),
      update: (value: unknown) => ((update = value), chain),
    };
    return chain;
  });
  return { db: { from } as never, updates };
}

const row = (overrides: Record<string, unknown> = {}) => ({
  id: orphan,
  user_id: host,
  protocol: 'legacy',
  created_at: new Date(now - 10 * 60_000).toISOString(),
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue(null);
  mocks.record.mockResolvedValue(undefined);
});

it('closes a session the room no longer records so a new Start can run', async () => {
  const { db, updates } = dbWith(row({ user_id: cohost }));
  await expect(
    closeOrphanedLegacySession({ db, meetingId, actorId: host, now })
  ).resolves.toBe(true);
  expect(mocks.record).not.toHaveBeenCalled();
  expect(updates).toEqual([
    {
      value: { ended_at: new Date(now).toISOString() },
      filters: [
        ['eq', 'id', orphan],
        ['is', 'ended_at', null],
      ],
    },
  ]);
});

it('closes the caller’s own session still shown in the room, room first', async () => {
  mocks.read.mockResolvedValue({
    sessionId: orphan,
    protocol: 'legacy',
    generation: 0,
  });
  const { db, updates } = dbWith(row());
  await expect(
    closeOrphanedLegacySession({ db, meetingId, actorId: host, now })
  ).resolves.toBe(true);
  expect(mocks.record).toHaveBeenCalledWith({
    meetingId,
    actorId: host,
    sessionId: orphan,
    active: false,
  });
  expect(updates).toHaveLength(1);
});

it('refuses the Start and closes nothing when the room close fails', async () => {
  mocks.read.mockResolvedValue({
    sessionId: orphan,
    protocol: 'legacy',
    generation: 0,
  });
  mocks.record.mockRejectedValue(new Error('room unavailable'));
  const { db, updates } = dbWith(row());
  await expect(
    closeOrphanedLegacySession({ db, meetingId, actorId: host, now })
  ).rejects.toThrow('room unavailable');
  expect(updates).toEqual([]);
});

it.each([
  [
    'another host’s session the room still records',
    row({ user_id: cohost }),
    { sessionId: orphan, protocol: 'legacy', generation: 0 },
  ],
  [
    'a session still settling into the room',
    row({ created_at: new Date(now - 5_000).toISOString() }),
    null,
  ],
  ['a per-speaker session', row({ protocol: 'self_v1' }), null],
  ['a session that already closed', null, null],
])('keeps %s and refuses the Start', async (_name, open, recorded) => {
  mocks.read.mockResolvedValue(recorded);
  const { db, updates } = dbWith(open);
  await expect(
    closeOrphanedLegacySession({ db, meetingId, actorId: host, now })
  ).rejects.toMatchObject({
    status: 409,
    message: 'A transcription session is already running',
  });
  expect(mocks.record).not.toHaveBeenCalled();
  expect(updates).toEqual([]);
});
