import { MIRA_PRIVATE_NOTICE_VERSION } from '@tuturuuu/realtime/meet';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  room: vi.fn(),
  accountFlow: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../call/server/room-service', () => ({ callRoomService: f.room }));
vi.mock('./account-confirmation', () => ({
  requireMiraAccountConfirmation: f.confirm,
  usesMiraAccountConfirmation: f.accountFlow,
}));

import { MeetCallAccessError } from '../../call/lib/call-access';
import {
  recordPrivateMiraChoice,
  requirePrivateMiraChoice,
} from './private-consent';

const access = {
  user: { id: 'owner' },
  meeting: { id: 'meeting', ws_id: 'workspace' },
} as unknown as Parameters<typeof recordPrivateMiraChoice>[0];
const initialize = {
  action: 'mira.private.initialize',
  version: MIRA_PRIVATE_NOTICE_VERSION,
} as const;
const snapshot = (choice: 'continue' | 'mute' | null) => ({
  version: MIRA_PRIVATE_NOTICE_VERSION,
  admitted: true,
  choice: choice && {
    choice,
    version: MIRA_PRIVATE_NOTICE_VERSION,
    meetingId: 'meeting',
    accountId: 'owner',
    recordedAt: 1,
    revision: 2,
  },
  sessions: [],
});

beforeEach(() => vi.resetAllMocks());

it('returns the recorded Continue when the room answer was lost', async () => {
  f.room
    .mockRejectedValueOnce(new MeetCallAccessError(503, 'Unavailable'))
    .mockResolvedValueOnce(snapshot('continue'));
  await expect(recordPrivateMiraChoice(access, initialize)).resolves.toEqual(
    snapshot('continue')
  );
  expect(f.room).toHaveBeenLastCalledWith(access, {
    action: 'mira.private.read',
  });
});

it('keeps the failure when the room did not record the choice', async () => {
  const lost = new TypeError('fetch failed');
  f.room.mockRejectedValueOnce(lost).mockResolvedValueOnce(snapshot('mute'));
  await expect(recordPrivateMiraChoice(access, initialize)).rejects.toBe(lost);
  // A read that also fails keeps the original failure too.
  f.room
    .mockRejectedValueOnce(lost)
    .mockRejectedValueOnce(new MeetCallAccessError(503, 'Unavailable'));
  await expect(recordPrivateMiraChoice(access, initialize)).rejects.toBe(lost);
});

it('passes a room refusal through without reading back', async () => {
  const refusal = new MeetCallAccessError(409, 'Private Mira is off');
  f.room.mockRejectedValueOnce(refusal);
  await expect(
    recordPrivateMiraChoice(access, {
      action: 'mira.private.choice',
      choice: 'continue',
      version: MIRA_PRIVATE_NOTICE_VERSION,
    })
  ).rejects.toBe(refusal);
  expect(f.room).toHaveBeenCalledTimes(1);
});

it('initializes an activity’s first use only after account confirmation', async () => {
  f.accountFlow.mockReturnValue(true);
  f.room
    .mockResolvedValueOnce(snapshot(null))
    .mockResolvedValueOnce(snapshot('continue'));
  await expect(
    requirePrivateMiraChoice(access, { initialize: true })
  ).resolves.toEqual(snapshot('continue').choice);
  expect(f.confirm).toHaveBeenCalledWith(access);
  expect(f.room).toHaveBeenNthCalledWith(2, access, initialize);
});

it.each(['v1', 'unconfirmed', 'muted', 'race'] as const)(
  'does not grant private activity consent when %s',
  async (caseName) => {
    f.accountFlow.mockReturnValue(caseName !== 'v1');
    const refusal = new MeetCallAccessError(403, 'Confirmation required');
    if (caseName === 'unconfirmed') f.confirm.mockRejectedValue(refusal);
    f.room.mockResolvedValueOnce(
      snapshot(caseName === 'muted' ? 'mute' : null)
    );
    if (caseName === 'race')
      f.room.mockRejectedValueOnce(
        new MeetCallAccessError(409, 'Private Mira is off')
      );
    await expect(
      requirePrivateMiraChoice(access, { initialize: true })
    ).rejects.toMatchObject({
      status: caseName === 'race' ? 409 : 403,
    });
    expect(f.room).toHaveBeenCalledTimes(
      caseName === 'unconfirmed' ? 0 : caseName === 'race' ? 2 : 1
    );
  }
);
