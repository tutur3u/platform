import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  room: vi.fn(),
  optIn: vi.fn(),
  owner: vi.fn(),
  rpc: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
}));
vi.mock('server-only', () => ({}));
vi.mock('../../call/server/room-service', () => ({ callRoomService: f.room }));
vi.mock('./workspace-acceptance', () => ({
  readStoredMeetAiWorkspaceOptIn: f.optIn,
}));
vi.mock('./mira-attestation', () => ({ readMiraWorkspaceOwnerId: f.owner }));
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

/** An in-memory notifications table behind the service-role client. */
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => {
    throw new Error('no bindings');
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value);
          return query;
        },
        gte: (column: string, value: string) => {
          filters.push((row) => String(row[column]) >= value);
          return query;
        },
        then: (resolve: (value: unknown) => void) =>
          resolve({
            count: f.rows.filter((row) => filters.every((keep) => keep(row)))
              .length,
            error: null,
          }),
      };
      return query;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      f.rpc(name, args);
      f.rows.push({
        user_id: args.p_user_id,
        ws_id: args.p_ws_id,
        code: args.p_code,
        entity_id: args.p_entity_id,
        created_at: new Date(clock.now).toISOString(),
      });
      return { data: 'id', error: null };
    },
  }),
}));

import {
  MIRA_ENABLE_REQUEST_CODE,
  MIRA_ENABLE_REQUEST_LIMIT,
  notifyMiraOwnerOfEnableRequest,
} from './mira-owner-notice';

const clock = { now: Date.parse('2026-12-03T03:00:00Z') };
const WS = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';

const access = (meetingId: string, userId = MEMBER, guest = false) =>
  ({
    user: { id: userId },
    meeting: { id: meetingId, ws_id: WS },
    isHost: false,
    canReadWorkspace: !guest,
    ...(guest ? { guest: true } : {}),
  }) as never;

const notify = (meetingId: string, userId?: string, guest?: boolean) =>
  notifyMiraOwnerOfEnableRequest(
    access(meetingId, userId, guest),
    undefined,
    () => new Date(clock.now)
  );

const meeting = (n: number) =>
  `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

beforeEach(() => {
  vi.resetAllMocks();
  f.rows = [];
  clock.now = Date.parse('2026-12-03T03:00:00Z');
  f.room.mockResolvedValue({});
  f.optIn.mockResolvedValue('terms_required');
  f.owner.mockResolvedValue(OWNER);
});

describe('telling the workspace owner that a meeting asked for Mira', () => {
  it('notifies the owner once per workspace and meeting, with a settings target and no meeting content', async () => {
    expect(await notify(meeting(1))).toBe('sent');
    expect(await notify(meeting(1))).toBe('duplicate');
    expect(await notify(meeting(1), undefined, true)).toBe('duplicate');
    expect(f.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = f.rpc.mock.calls[0]!;
    expect(name).toBe('create_notification');
    expect(args).toMatchObject({
      p_ws_id: WS,
      p_user_id: OWNER,
      p_code: MIRA_ENABLE_REQUEST_CODE,
      p_entity_type: 'meet_mira_terms',
      p_entity_id: meeting(1),
      p_data: { meetingId: meeting(1), blocker: 'workspace_terms' },
    });
    // The requester is never named and nothing said in the meeting is sent.
    expect(args).not.toHaveProperty('p_created_by');
    expect(JSON.stringify(args)).not.toContain(MEMBER);
    expect(Object.keys(args.p_data)).toEqual(['meetingId', 'blocker']);
  });

  it('bounds how many meetings can notify the owner within the window', async () => {
    for (let n = 1; n <= MIRA_ENABLE_REQUEST_LIMIT; n++)
      expect(await notify(meeting(n))).toBe('sent');
    expect(await notify(meeting(99))).toBe('rate_limited');
    clock.now += 60 * 60_000 + 1;
    expect(await notify(meeting(99))).toBe('sent');
    expect(f.rpc).toHaveBeenCalledTimes(MIRA_ENABLE_REQUEST_LIMIT + 1);
  });

  it('sends one notice for simultaneous requests from the same meeting', async () => {
    const results = await Promise.all([
      notify(meeting(1)),
      notify(meeting(1)),
      notify(meeting(1)),
    ]);
    expect(results.filter((result) => result === 'sent')).toHaveLength(1);
    expect(f.rpc).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the terms are accepted or the owner asked', async () => {
    f.optIn.mockResolvedValue('accepted');
    expect(await notify(meeting(1))).toBe('not_needed');
    f.optIn.mockResolvedValue('terms_required');
    expect(await notify(meeting(1), OWNER)).toBe('not_needed');
    f.owner.mockResolvedValue(null);
    expect(await notify(meeting(1))).toBe('not_needed');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('refuses someone who is not in the meeting before reading anything', async () => {
    f.room.mockRejectedValue(Object.assign(new Error('no'), { status: 403 }));
    await expect(notify(meeting(1))).rejects.toMatchObject({ status: 403 });
    expect(f.optIn).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('asks the requester to retry when the terms cannot be read', async () => {
    f.optIn.mockResolvedValue('unreadable');
    await expect(notify(meeting(1))).rejects.toMatchObject({ status: 503 });
    expect(f.rpc).not.toHaveBeenCalled();
  });
});
