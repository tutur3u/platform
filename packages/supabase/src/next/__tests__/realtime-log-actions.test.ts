import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const WS = '2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f';
const USER = '607b78bc-0dca-4ba5-a34a-6bf4665913b2';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  recordRealtimeLog: vi.fn(),
}));

vi.mock('../server', () => ({ createClient: mocks.createClient }));
vi.mock('../auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));
vi.mock('../realtime-log-recorder', () => ({
  recordRealtimeLog: mocks.recordRealtimeLog,
}));

import { addRealtimeLog } from '../realtime-log-actions';

type Filters = Array<[string, unknown]>;

function sessionClient(rows: {
  member?: { ws_id: string } | null;
  workspace?: { id: string } | null;
}) {
  const calls: Array<{ table: string; filters: Filters }> = [];
  const from = vi.fn((table: string) => {
    const filters: Filters = [];
    calls.push({ table, filters });
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      maybeSingle: async () => ({
        data:
          table === 'workspace_members'
            ? (rows.member ?? null)
            : (rows.workspace ?? null),
        error: null,
      }),
    };
    return builder;
  });
  return { client: { from }, calls };
}

function signIn(rows: Parameters<typeof sessionClient>[0]) {
  const session = sessionClient(rows);
  mocks.createClient.mockResolvedValue(session.client);
  mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
    user: { id: USER },
    authError: null,
  });
  return session;
}

describe('addRealtimeLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('records for the session user in a workspace they belong to', async () => {
    const { calls } = signIn({ member: { ws_id: WS } });

    await addRealtimeLog(WS, USER, 'info', 'realtime:board-1 joined', {
      ignored: true,
    });

    expect(calls[0]).toEqual({
      table: 'workspace_members',
      filters: [
        ['ws_id', WS],
        ['user_id', USER],
      ],
    });
    expect(mocks.recordRealtimeLog).toHaveBeenCalledWith({
      wsId: WS,
      userId: USER,
      kind: 'info',
      message: 'realtime:board-1 joined',
    });
  });

  it('records the session user when the caller passes no user', async () => {
    signIn({ member: { ws_id: WS } });

    await addRealtimeLog(WS, null, 'warn', 'reconnecting');

    expect(mocks.recordRealtimeLog).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS, userId: USER })
    );
  });

  it('resolves a workspace handle to its ID', async () => {
    const { calls } = signIn({ workspace: { id: WS } });

    await addRealtimeLog('Team-One', USER, 'info', 'subscribed');

    expect(calls[0]?.table).toBe('workspaces');
    expect(calls[0]?.filters).toEqual(
      expect.arrayContaining([
        ['workspace_members.user_id', USER],
        ['handle', 'team-one'],
      ])
    );
    expect(mocks.recordRealtimeLog).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS })
    );
  });

  it('resolves the personal workspace for the session user', async () => {
    const { calls } = signIn({ workspace: { id: WS } });

    await addRealtimeLog('personal', USER, 'info', 'subscribed');

    expect(calls[0]?.filters).toEqual(
      expect.arrayContaining([
        ['workspace_members.user_id', USER],
        ['personal', true],
      ])
    );
    expect(mocks.recordRealtimeLog).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS })
    );
  });

  it('resolves the internal alias to the root workspace', async () => {
    const root = '00000000-0000-0000-0000-000000000000';
    const { calls } = signIn({ member: { ws_id: root } });

    await addRealtimeLog('internal', USER, 'info', 'subscribed');

    expect(calls[0]?.filters).toEqual([
      ['ws_id', root],
      ['user_id', USER],
    ]);
    expect(mocks.recordRealtimeLog).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: root })
    );
  });

  it('does not throw when the session lookup fails', async () => {
    mocks.createClient.mockRejectedValue(new Error('cookies unavailable'));

    await expect(
      addRealtimeLog(WS, USER, 'error', 'failed')
    ).resolves.toBeUndefined();
    expect(mocks.recordRealtimeLog).not.toHaveBeenCalled();
    expect(console.error as Mock).toHaveBeenCalledWith(
      '[RealtimeLogAggregator] Failed to add log:',
      expect.any(Error)
    );
  });
});
