import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  room: vi.fn(),
  rpc: vi.fn(),
  perm: vi.fn(),
  links: [] as Record<string, unknown>[],
  boards: [] as Record<string, unknown>[],
  inserted: [] as unknown[],
  deleted: [] as unknown[],
  insertError: null as null | { message: string },
}));
vi.mock('server-only', () => ({}));
vi.mock('./room-service', () => ({ callRoomService: fx.room }));
vi.mock('./guest-whiteboard-limiter', () => ({
  meetGuestWhiteboardLimiter: async () => null,
}));
vi.mock('./documents', () => ({
  channelEndpoint: () => new URL('wss://rt.example.invalid/channels'),
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {
    constructor(public status: number) {
      super('x');
    }
  },
  accountPrivateRpc: fx.rpc,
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
      insert: (value: unknown) => {
        fx.inserted.push(value);
        return c;
      },
      delete: () => ({
        eq: async (_k: string, v: unknown) => fx.deleted.push(v),
      }),
      single: async () => ({
        data: fx.insertError ? null : { id: 'new-board' },
        error: fx.insertError,
      }),
      then: (resolve: (v: unknown) => void) =>
        resolve({ data: rows(), error: null }),
    };
    return c;
  };
  const db: any = {
    from: () => chain(() => fx.boards),
    rpc: fx.perm,
    schema: () => ({ from: () => chain(() => fx.links) }),
  };
  return { createAdminClient: async () => db };
});

const mod = await import('./whiteboard');
const meetingId = '11111111-2222-4333-8444-555555555555';
const wsId = '22222222-3333-4444-8555-666666666666';
const b1 = '33333333-4444-4555-8666-777777777777';
const b2 = '44444444-5555-4666-8777-888888888888';
const viewer = (over: object = {}) =>
  ({
    user: { id: 'actor' },
    meeting: { id: meetingId, ws_id: wsId },
    canReadWorkspace: true,
    isHost: false,
    displayName: 'Ada',
    ...over,
  }) as never;

beforeEach(() => {
  process.env.MEET_GUEST_WHITEBOARD = 'true';
  // An ended room refuses every live read, as `programming.read` and
  // `board.access` do once the snapshot is ended.
  fx.room.mockReset().mockRejectedValue(new Error('room ended'));
  fx.perm.mockReset().mockResolvedValue({ data: false, error: null });
  fx.links = [
    { whiteboard_id: b1, ws_id: wsId, guest_access: 'none' },
    { whiteboard_id: b2, ws_id: wsId, guest_access: 'view' },
  ];
  fx.boards = [
    { id: b1, title: 'Plan', archived_at: null, updated_at: 't' },
    { id: b2, title: 'Old', archived_at: 'gone', updated_at: 't' },
  ];
});

describe('recap list', () => {
  it('lists linked boards for a member after the room ended', async () => {
    await expect(mod.listMeetingWhiteboards(viewer())).rejects.toThrow(
      'room ended'
    );
    await expect(mod.listEndedMeetingWhiteboards(viewer())).resolves.toEqual({
      links: [{ boardId: b1, title: 'Plan' }],
    });
    expect(fx.room).toHaveBeenCalledTimes(1);
  });

  it('lists boards for the host', async () => {
    const result = await mod.listEndedMeetingWhiteboards(
      viewer({ isHost: true })
    );
    expect(result.links).toHaveLength(1);
  });

  it('refuses a signed-in attendee who is not a workspace member', async () => {
    await expect(
      mod.listEndedMeetingWhiteboards(viewer({ canReadWorkspace: false }))
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses an anonymous guest', async () => {
    await expect(
      mod.listEndedMeetingWhiteboards(
        viewer({ guest: true, canReadWorkspace: false })
      )
    ).rejects.toMatchObject({ status: 403 });
  });
});
