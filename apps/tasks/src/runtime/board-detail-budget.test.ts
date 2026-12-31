import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  handleTaskRouteGET: vi.fn(),
  getProxySessionSubjectKey: vi.fn(),
  hasCachedIpBlockAppealRelief: vi.fn(),
  headers: vi.fn(),
  isIPBlocked: vi.fn(),
  isIPBlockedEdge: vi.fn(),
  readUserSuspension: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: mocks.headers,
}));
vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  NextRequest: class {
    constructor(readonly url: URL) {}
  },
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  attachSupabaseAuthUser: (client: unknown) => client,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/tasks-api/server/tasks/route', () => ({
  handleTaskRouteGET: mocks.handleTaskRouteGET,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => '203.0.113.9',
}));
vi.mock('@tuturuuu/utils/abuse-protection/abuse-subject', () => ({
  abuseSubject: (_headers: unknown, ip: string) => `subject:${ip}`,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  getProxySessionSubjectKeyFromCookieHeader: mocks.getProxySessionSubjectKey,
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  hasCachedIpBlockAppealRelief: mocks.hasCachedIpBlockAppealRelief,
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge', () => ({
  isIPBlockedEdge: mocks.isIPBlockedEdge,
}));
vi.mock('@tuturuuu/utils/abuse-protection/recent-ip-block', () => ({
  isIPBlockedReusingRecentClear: mocks.isIPBlocked,
}));
vi.mock('../lib/session-security-lookups', () => ({
  readUserSuspension: mocks.readUserSuspension,
}));

const access = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  canEditTaskBoardAccess: (value: { permission?: string }) =>
    value.permission === 'edit',
  resolveTaskBoardAccess: access,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: (id: string) => id,
}));
const { loadBoardSnapshot } = await import('./board-snapshot.server');
const board = {
  id: '44444444-4444-4444-8444-444444444444',
  ws_id: '22222222-2222-4222-8222-222222222222',
  task_lists: [{ id: 'ready-list' }],
};

it('returns the authorized board and list metadata when the optional guest share count stalls', async () => {
  vi.useFakeTimers();
  try {
    mocks.headers.mockResolvedValue(new Headers());
    mocks.handleTaskRouteGET.mockResolvedValue(
      Response.json({ tasks: [], count: 0 })
    );
    mocks.isIPBlocked.mockResolvedValue(null);
    mocks.isIPBlockedEdge.mockResolvedValue(null);
    mocks.readUserSuspension.mockResolvedValue(null);

    const shares = vi.fn(() => new Promise<never>(() => {}));
    const detail = vi.fn(async () => ({ data: board, error: null }));
    const sbAdmin = {
      from: (table: string) => ({
        select: () => ({
          in: async () => ({ data: [], error: null }),
          eq: () =>
            table === 'task_board_shares' ? shares() : { maybeSingle: detail },
        }),
      }),
    };
    mocks.createAdminClient.mockResolvedValue(sbAdmin);
    access.mockResolvedValue({
      access: { mode: 'member', permission: 'edit' },
      boardId: board.id,
      wsId: board.ws_id,
      board,
    });
    let snapshot: Awaited<ReturnType<typeof loadBoardSnapshot>> | undefined;
    let failure: unknown;
    const pending = loadBoardSnapshot({
      user: { id: 'review-user' } as Parameters<
        typeof loadBoardSnapshot
      >[0]['user'],
      wsId: board.ws_id,
      boardId: board.id,
    });
    void pending.then(
      (value) => {
        snapshot = value;
      },
      (error: unknown) => {
        failure = error;
      }
    );
    await vi.advanceTimersByTimeAsync(6_001);
    expect(access).toHaveBeenCalledOnce();
    expect(shares).toHaveBeenCalledOnce();
    expect(detail).toHaveBeenCalledOnce();
    expect(failure).toBeUndefined();
    expect(snapshot?.board.task_lists).toEqual(board.task_lists);
    expect(snapshot?.board).not.toHaveProperty('has_guest_access');
  } finally {
    vi.useRealTimers();
  }
});

it.each(['deadline', 'disconnect'])(
  'aborts required service-role detail reads on %s',
  async (scenario) => {
    vi.useFakeTimers();
    try {
      const disconnect = new AbortController();
      const transport = vi.spyOn(globalThis, 'fetch').mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason),
              { once: true }
            );
          })
      );
      mocks.createAdminClient.mockImplementation(async (options) => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                (options?.fetch ?? globalThis.fetch)(
                  'https://database.invalid/board'
                ),
            }),
          }),
        }),
      }));
      access.mockResolvedValue({
        access: { mode: 'member' },
        boardId: board.id,
        wsId: board.ws_id,
        board,
      });
      let failure: unknown;
      void loadBoardSnapshot({
        user: { id: 'review-user' } as Parameters<
          typeof loadBoardSnapshot
        >[0]['user'],
        wsId: board.ws_id,
        boardId: board.id,
        requestSignal: disconnect.signal,
      }).catch((error: unknown) => {
        failure = error;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(transport).toHaveBeenCalled();
      const signal = transport.mock.calls[0]?.[1]?.signal;
      expect(signal?.aborted).toBe(false);
      if (scenario === 'disconnect') disconnect.abort();
      await vi.advanceTimersByTimeAsync(scenario === 'disconnect' ? 0 : 6_001);
      expect(signal?.aborted).toBe(true);
      expect(failure).toMatchObject({
        name: scenario === 'disconnect' ? 'AbortError' : 'TimeoutError',
      });
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  }
);
