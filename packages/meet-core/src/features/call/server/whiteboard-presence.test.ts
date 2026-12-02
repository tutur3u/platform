import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  boardPresenceKey,
  verifyBoardPresenceClaim,
} from '@tuturuuu/realtime/meet/board-presence';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  links: [] as Record<string, unknown>[],
  boards: [] as Record<string, unknown>[],
}));
vi.mock('server-only', () => ({}));
vi.mock('./room-service', () => ({ callRoomService: async () => ({}) }));
vi.mock('./guest-whiteboard-limiter', () => ({
  meetGuestWhiteboardLimiter: async () => null,
}));
vi.mock('./documents', () => ({
  channelEndpoint: () => new URL('wss://rt.example.invalid/channels'),
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {},
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
  accountPrivateRpc: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const chain = (rows: () => unknown) => {
    const c: any = {
      select: () => c,
      eq: () => c,
      is: () => c,
      in: () => c,
      order: () => c,
      limit: () => c,
      then: (resolve: (v: unknown) => void) =>
        resolve({ data: rows(), error: null }),
    };
    return c;
  };
  const db: any = {
    from: () => chain(() => fx.boards),
    rpc: async () => ({ data: false, error: null }),
    schema: () => ({ from: () => chain(() => fx.links) }),
  };
  return { createAdminClient: async () => db };
});

const mod = await import('./whiteboard');
const secret = 'disposable-test-secret';
const meetingId = '11111111-2222-4333-8444-555555555555';
const wsId = '22222222-3333-4444-8555-666666666666';
const b1 = '33333333-4444-4555-8666-777777777777';
const presenceKey = boardPresenceKey(secret, meetingId, b1);
const member = () =>
  ({
    user: { id: 'actor' },
    meeting: { id: meetingId, ws_id: wsId },
    canReadWorkspace: true,
    isHost: true,
    displayName: 'Ada',
  }) as never;

const guest = () =>
  ({
    guest: true,
    user: { id: 'guest-1' },
    meeting: { id: meetingId, ws_id: wsId },
    canReadWorkspace: false,
    isHost: false,
    displayName: 'Gus',
  }) as never;

beforeEach(() => {
  process.env.MEET_REALTIME_TOKEN_SECRET = secret;
  process.env.MEET_GUEST_WHITEBOARD = 'true';
  fx.links = [{ whiteboard_id: b1, ws_id: wsId, guest_access: 'view' }];
  fx.boards = [
    { id: b1, title: 'Plan', archived_at: null, updated_at: 't' },
    { id: 'other', title: 'Spare', archived_at: null, updated_at: 't' },
  ];
});

describe('board presence', () => {
  it('keys presence only for linked boards, and only with the secret', async () => {
    const result = await mod.listMeetingWhiteboards(member());
    expect(result.links[0]?.presenceKey).toBe(presenceKey);
    expect(result.available[0]).not.toHaveProperty('presenceKey');
    delete process.env.MEET_REALTIME_TOKEN_SECRET;
    const unkeyed = await mod.listMeetingWhiteboards(member());
    expect(unkeyed.links[0]).not.toHaveProperty('presenceKey');
  });

  it('issues an anonymous guest no claim, as guests never name a board', async () => {
    const result = await mod.joinMeetingWhiteboard(guest(), b1);
    expect(result.role).toBe('view');
    expect(result).not.toHaveProperty('presenceClaim');
  });

  it('signs a claim for the joined board, room and account', async () => {
    const result = await mod.joinMeetingWhiteboard(member(), b1);
    const sender = {
      roomId: `${wsId}:${meetingId}`,
      accountId: 'actor',
      nowSeconds: Math.floor(Date.now() / 1000),
    };
    const claim = result.presenceClaim ?? '';
    expect(verifyBoardPresenceClaim(claim, secret, sender)).toEqual({
      key: presenceKey,
      exp: (verifyRealtimePayload(result.token, secret) as { exp: number }).exp,
    });
    expect(
      verifyBoardPresenceClaim(claim, secret, {
        ...sender,
        accountId: 'guest-1',
      })
    ).toBeNull();
    // The claim lapses with the board ticket it was issued beside.
    const ticket = verifyRealtimePayload(result.token, secret) as {
      exp: number;
    };
    expect(
      verifyBoardPresenceClaim(claim, secret, {
        ...sender,
        nowSeconds: ticket.exp,
      })
    ).toBeNull();
  });
});
