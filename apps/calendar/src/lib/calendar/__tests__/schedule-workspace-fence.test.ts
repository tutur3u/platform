// @vitest-environment node
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeSupabase,
  type RecordedQuery,
  writesTo,
} from '@/lib/calendar/test-fixtures/fake-supabase';
import {
  dailyHabit,
  schedulableTask,
} from '@/lib/calendar/test-fixtures/schedule-rows';

const WS = '00000000-0000-4000-8000-0000000000a1';
const OTHER_OK = '00000000-0000-4000-8000-0000000000a2';
const FOREIGN = '00000000-0000-4000-8000-0000000000a3';
const EMPTY = '00000000-0000-4000-8000-0000000000a4';
const PERSONAL = '00000000-0000-4000-8000-0000000000a5';
const USER = '00000000-0000-4000-8000-0000000000b1';
const OUTSIDER = '00000000-0000-4000-8000-0000000000b2';
const GUEST = '00000000-0000-4000-8000-0000000000b3';

const T_OWN = '00000000-0000-4000-8000-0000000000c1';
const T_ALLOWED = '00000000-0000-4000-8000-0000000000c2';
const T_FOREIGN = '00000000-0000-4000-8000-0000000000c3';
const T_NO_BOARD = '00000000-0000-4000-8000-0000000000c4';
const T_EMPTY_WS = '00000000-0000-4000-8000-0000000000c5';
const T_UNKNOWN = '00000000-0000-4000-8000-0000000000c6';
const H_OWN = '00000000-0000-4000-8000-0000000000d1';
const H_FOREIGN = '00000000-0000-4000-8000-0000000000d3';

const mocks = vi.hoisted(() => ({
  appSessionToken: null as string | null,
  appSessionUser: '',
  cookieUser: null as { id: string } | null,
  canManageCalendar: true,
  db: null as any,
  rpcCalls: [] as Array<[string, Record<string, unknown>]>,
  sessionAdminTables: [] as string[],
}));

// has_workspace_permission answers for p_user_id, not for the client's
// session: a member row and the manage_calendar grant (mocks.canManageCalendar).
function permissionRpc(fn: string, args: Record<string, unknown>) {
  mocks.rpcCalls.push([fn, args]);
  if (fn !== 'has_workspace_permission') return { data: null, error: null };
  const member = (mocks.db.tables.workspace_members ?? []).some(
    (row: Record<string, unknown>) =>
      row.ws_id === args.p_ws_id && row.user_id === args.p_user_id
  );
  return { data: mocks.canManageCalendar && member, error: null };
}

function cookieClient() {
  return {
    kind: 'cookie',
    from: (table: string) => mocks.db.client.from(table),
    rpc: async (fn: string, args: Record<string, unknown>) =>
      permissionRpc(fn, args),
  };
}

// The service-role client app-session admission hands the handler.
const SESSION_ADMIN = {
  kind: 'session-service-role',
  from: (table: string) => {
    mocks.sessionAdminTables.push(table);
    return mocks.db.client.from(table);
  },
  rpc: async (fn: string, args: Record<string, unknown>) =>
    permissionRpc(fn, args),
};

vi.mock('@tuturuuu/auth/app-session', () => ({
  attachSupabaseAuthUser: () => SESSION_ADMIN,
  createAppSessionUser: (claims: { sub: string }) => ({ id: claims.sub }),
  getAppSessionTokenFromRequest: () => mocks.appSessionToken,
  verifyAppSessionRequest: () => ({
    claims: {
      iat: 1,
      origin_app: 'web',
      sub: mocks.appSessionUser,
      target_app: 'calendar',
    },
    ok: true,
  }),
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  CLI_APP_ACCESS_SCOPE: 'cli',
  CLI_APP_TARGET_APP: 'cli',
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () =>
    mocks.cookieUser
      ? { user: mocks.cookieUser, authError: null }
      : { user: null, authError: new Error('No session') },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => mocks.db.client,
  createClient: async () => cookieClient(),
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => '203.0.113.7',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection/backend-rate-limit', () => ({
  cascadeBackendRateLimitToProxyBan: vi.fn(),
  isBackendRateLimitError: () => false,
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  writeVerifiedSessionCacheForSubjects: vi.fn(),
}));
vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  validateAiTempAuthRequest: async () => ({ status: 'missing' }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  hasAuthenticatedApiSession: () => false,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  // Mirrors the helper: a MEMBER-type row of (wsId, userId), read through the
  // client the route passes.
  verifyWorkspaceMembershipType: async ({
    supabase,
    userId,
    wsId,
  }: {
    supabase: any;
    userId: string;
    wsId: string;
  }) => {
    const { data } = await supabase
      .from('workspace_members')
      .select('type')
      .eq('ws_id', wsId)
      .eq('user_id', userId)
      .maybeSingle();
    if (!data) return { ok: false, error: 'membership_missing' };
    return data.type === 'MEMBER'
      ? { ok: true, membershipType: 'MEMBER' }
      : { ok: false, error: 'membership_type_mismatch' };
  },
}));
vi.mock('@/lib/abuse-risk', () => ({
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
  resolveWebAbuseDecision: async () => ({
    subjects: [],
    tier: 'standard',
    trustMultiplier: 1,
  }),
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@/lib/workspace-encryption', () => ({
  // Only the row stored as 'readable' can be decrypted.
  decryptEventsFromStorage: async (events: Record<string, unknown>[]) =>
    events.map((event) =>
      event.title === 'readable'
        ? { ...event, title: 'Planning', is_encrypted: false }
        : event
    ),
  decryptField: (value: string) => value,
  encryptEventForStorage: async (_ws: string, event: object) => ({
    ...event,
    is_encrypted: false,
  }),
  getWorkspaceKey: async () => null,
}));

import {
  listActiveHabitSkipDates,
  revokeHabitSkip,
  upsertHabitSkip,
} from '@/lib/calendar/habit-skips';
import { createEventsFromPreview } from '@/lib/calendar/schedule-apply';

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ wsId: string }> }
) => Promise<Response>;

const ALL_TASKS = [T_OWN, T_ALLOWED, T_FOREIGN, T_NO_BOARD, T_EMPTY_WS];

/** The task list answers with `ownTasks`, so only the fence can drop them. */
function seed(ownTasks = [...ALL_TASKS, T_UNKNOWN]) {
  const workspace = (id: string) => ({
    id,
    personal: false,
    creator_id: null,
    timezone: 'UTC',
  });
  const member = (ws_id: string, user_id: string, type = 'MEMBER') => ({
    ws_id,
    user_id,
    type,
  });
  return fakeSupabase(
    {
      workspaces: [
        ...[WS, OTHER_OK, FOREIGN, EMPTY].map(workspace),
        { ...workspace(PERSONAL), personal: true, creator_id: OUTSIDER },
      ],
      workspace_members: [
        member(WS, USER),
        member(OTHER_OK, USER),
        member(FOREIGN, OUTSIDER),
        member(WS, GUEST, 'GUEST'),
        member(PERSONAL, OUTSIDER),
        member(PERSONAL, USER),
      ],
      tasks: [
        { id: T_OWN, name: 'own', ws_id: WS },
        { id: T_ALLOWED, name: 'allowed', ws_id: OTHER_OK },
        { id: T_FOREIGN, name: 'foreign', ws_id: FOREIGN },
        { id: T_NO_BOARD, name: 'no board', ws_id: null },
        { id: T_EMPTY_WS, name: 'empty', ws_id: EMPTY },
      ],
      workspace_habits: [dailyHabit(H_OWN, WS), dailyHabit(H_FOREIGN, FOREIGN)],
    },
    {
      rpc: (fn, args) => {
        mocks.rpcCalls.push([fn, args]);
        return fn === 'get_user_tasks_with_relations'
          ? ownTasks.map((id) => schedulableTask(id))
          : null;
      },
    }
  );
}

const START = new Date(Date.now() + 86_400_000);
function previewEvent(type: 'task' | 'habit', sourceId: string, hour: number) {
  const start = new Date(START);
  start.setUTCHours(hour, 0, 0, 0);
  const end = new Date(start.getTime() + 30 * 60_000);
  return {
    type,
    source_id: sourceId,
    title: `${type} ${sourceId.slice(-2)}`,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    occurrence_date: start.toISOString().slice(0, 10),
  };
}

function request(path: string, body?: unknown, method = 'POST', auth?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (auth) headers.authorization = auth;
  return new Request(`https://calendar.example.com${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers,
  }) as unknown as NextRequest;
}

async function applySchedule(
  previewEvents: unknown[] | undefined,
  wsId = WS,
  auth?: string
) {
  const { POST } =
    await import('@/app/api/v1/workspaces/[wsId]/calendar/schedule/route');
  return (POST as unknown as Handler)(
    request(
      `/api/v1/workspaces/${wsId}/calendar/schedule`,
      previewEvents ? { previewEvents } : { clientTimezone: 'UTC' },
      'POST',
      auth
    ),
    { params: Promise.resolve({ wsId }) }
  );
}

async function getStatus(wsId = WS) {
  const { GET } =
    await import('@/app/api/v1/workspaces/[wsId]/calendar/schedule/route');
  return (GET as unknown as Handler)(
    request(`/api/v1/workspaces/${wsId}/calendar/schedule`, undefined, 'GET'),
    { params: Promise.resolve({ wsId }) }
  );
}

async function postPreview(wsId = WS) {
  const { POST } =
    await import('@/app/api/v1/workspaces/[wsId]/calendar/schedule/preview/route');
  return (POST as unknown as Handler)(
    request(`/api/v1/workspaces/${wsId}/calendar/schedule/preview`, {
      clientTimezone: 'UTC',
    }),
    { params: Promise.resolve({ wsId }) }
  );
}

function linkedSources() {
  const linked = (table: string, column: string) =>
    writesTo(mocks.db.queries, table, 'insert').map(
      (q) => (q.values as Record<string, string>)[column]
    );
  return {
    tasks: linked('task_calendar_events', 'task_id'),
    habits: linked('habit_calendar_events', 'habit_id'),
    events: writesTo(mocks.db.queries, 'workspace_calendar_events', 'insert')
      .length,
  };
}

/** Every recorded write, so a test can show an id was never written. */
function writtenValues() {
  return JSON.stringify(
    (mocks.db.queries as RecordedQuery[])
      .filter((q) => q.action !== 'select')
      .map((q) => [q.table, q.values ?? null])
  );
}

function noWrites() {
  return (mocks.db.queries as RecordedQuery[]).filter(
    (q) => q.action !== 'select'
  );
}

beforeEach(() => {
  mocks.appSessionToken = null;
  mocks.appSessionUser = '';
  mocks.cookieUser = null;
  mocks.canManageCalendar = true;
  mocks.rpcCalls = [];
  mocks.sessionAdminTables = [];
  mocks.db = seed();
});

afterEach(() => {
  delete process.env.CRON_SECRET;
});

type SignIn = 'cookie' | 'app-session';
function signIn(mode: SignIn, userId = USER) {
  if (mode === 'cookie') mocks.cookieUser = { id: userId };
  else {
    mocks.appSessionToken = 'app-session-bearer';
    mocks.appSessionUser = userId;
  }
}

/** The app-session branch ran: its checks read through the service role. */
function expectAppSessionPath(mode: SignIn) {
  if (mode === 'app-session') {
    expect(mocks.sessionAdminTables).toContain('workspace_members');
  } else {
    expect(mocks.sessionAdminTables).toEqual([]);
  }
}

const UNLINKABLE = [
  ['a task of a workspace the caller is not in', 'task', T_FOREIGN],
  ['an unknown task id', 'task', T_UNKNOWN],
  ['a task that sits on no board', 'task', T_NO_BOARD],
  ['a task whose workspace has no members', 'task', T_EMPTY_WS],
  ['a habit of a workspace the caller is not in', 'habit', H_FOREIGN],
] as const;

describe.each(['cookie', 'app-session'] as const)(
  'schedule apply under %s sign-in',
  (mode) => {
    it.each(UNLINKABLE)('does not link %s', async (_name, type, sourceId) => {
      signIn(mode);
      const response = await applySchedule([
        previewEvent('task', T_OWN, 9),
        previewEvent(type, sourceId, 11),
      ]);

      expect(response.status).toBe(200);
      expect(linkedSources()).toEqual({
        tasks: [T_OWN],
        habits: [],
        events: 1,
      });
      expect(writtenValues()).not.toContain(sourceId);
      expect((await response.json()).events).toHaveLength(1);
      expectAppSessionPath(mode);
    });

    it('links a task and habit the caller may use, across their workspaces', async () => {
      signIn(mode);
      const response = await applySchedule([
        previewEvent('task', T_OWN, 9),
        previewEvent('task', T_ALLOWED, 10),
        previewEvent('habit', H_OWN, 12),
      ]);

      expect(response.status).toBe(200);
      expect(linkedSources()).toEqual({
        tasks: [T_OWN, T_ALLOWED],
        habits: [H_OWN],
        events: 3,
      });
      const [skipRevoke] = writesTo(
        mocks.db.queries,
        'habit_skipped_occurrences',
        'update'
      );
      expect(skipRevoke?.filters).toContainEqual(['eq', 'ws_id', WS]);
      expect(skipRevoke?.filters).toContainEqual(['eq', 'habit_id', H_OWN]);
    });

    it('refuses a member without the manage_calendar permission', async () => {
      signIn(mode);
      mocks.canManageCalendar = false;
      const response = await applySchedule([previewEvent('task', T_OWN, 9)]);

      expect(response.status).toBe(403);
      expect(noWrites()).toEqual([]);
      expect(mocks.rpcCalls).toContainEqual([
        'has_workspace_permission',
        { p_ws_id: WS, p_user_id: USER, p_permission: 'manage_calendar' },
      ]);
      expectAppSessionPath(mode);
    });

    it.each([
      ['a non-member', OUTSIDER, WS],
      ['a guest member', GUEST, WS],
      [
        'a member of a personal workspace who did not create it',
        USER,
        PERSONAL,
      ],
    ])('refuses %s before any write', async (_name, userId, wsId) => {
      signIn(mode, userId);
      const response = await applySchedule(
        [previewEvent('task', T_OWN, 9)],
        wsId
      );

      expect(response.status).toBe(403);
      expect((await response.json()).error).toBe(
        "You don't have access to this workspace"
      );
      expect(noWrites()).toEqual([]);
    });

    it('a member of another workspace cannot link its events to this workspace task', async () => {
      signIn(mode, OUTSIDER);
      const response = await applySchedule(
        [previewEvent('task', T_OWN, 9), previewEvent('habit', H_OWN, 10)],
        FOREIGN
      );

      expect(response.status).toBe(200);
      expect(linkedSources()).toEqual({ tasks: [], habits: [], events: 0 });
    });
  }
);

describe('schedule apply without a user (cron secret)', () => {
  it('links only habits of the scheduled workspace and no tasks', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const response = await applySchedule(
      [
        previewEvent('task', T_OWN, 9),
        previewEvent('task', T_ALLOWED, 10),
        previewEvent('habit', H_OWN, 11),
        previewEvent('habit', H_FOREIGN, 12),
      ],
      WS,
      'Bearer cron-test-secret'
    );

    expect(response.status).toBe(200);
    expect(linkedSources()).toEqual({ tasks: [], habits: [H_OWN], events: 1 });
  });
});

describe.each(['cookie', 'app-session'] as const)(
  'schedule status and preview under %s sign-in',
  (mode) => {
    it.each([
      ['status GET', getStatus],
      ['preview POST', postPreview],
    ])('%s admits a member', async (_name, call) => {
      signIn(mode);
      const response = await call();

      expect(response.status).toBe(200);
      expect(mocks.rpcCalls).toContainEqual([
        'get_user_tasks_with_relations',
        expect.objectContaining({ p_user_id: USER, p_ws_id: WS }),
      ]);
      expectAppSessionPath(mode);
    });

    it.each([
      ['status GET', getStatus],
      ['preview POST', postPreview],
    ])('%s refuses a non-member', async (_name, call) => {
      signIn(mode, OUTSIDER);
      const response = await call();

      expect(response.status).toBe(403);
      expect(
        mocks.rpcCalls.filter(([fn]) => fn === 'get_user_tasks_with_relations')
      ).toEqual([]);
    });
  }
);

/**
 * Under app-session the handlers read with the service role, so each read of
 * a workspace-owned table must name the workspace itself.
 */
describe('every workspace-owned read carries the workspace fence', () => {
  /** The column of each table that a read has to match with the workspace. */
  const FENCE: Record<string, string> = {
    habit_calendar_events: 'workspace_calendar_events.ws_id',
    habit_skipped_occurrences: 'ws_id',
    task_calendar_events: 'workspace_calendar_events.ws_id',
    workspace_calendar_events: 'ws_id',
    workspace_calendar_hour_settings: 'ws_id',
    workspace_habits: 'ws_id',
    workspace_scheduling_metadata: 'ws_id',
    workspaces: 'id',
  };
  const RUN_TABLES = [
    'workspace_habits',
    'workspace_calendar_events',
    'workspace_calendar_hour_settings',
    'habit_calendar_events',
    'task_calendar_events',
  ];

  /** `allowed` lists the only reads that may leave the workspace out. */
  function expectFenced(tables: string[], allowed: RecordedQuery[] = []) {
    const selects = (mocks.db.queries as RecordedQuery[]).filter(
      (q) => q.action === 'select'
    );
    expect(selects.map((q) => q.table)).toEqual(expect.arrayContaining(tables));
    const unfenced = selects.filter(({ filters, table }) => {
      const fence = JSON.stringify(['eq', FENCE[table], WS]);
      return FENCE[table] && !filters.some((f) => JSON.stringify(f) === fence);
    });
    expect(unfenced).toEqual(allowed);
  }

  it('apply that generates its own preview', async () => {
    signIn('app-session');
    mocks.db = seed([T_OWN]);
    const response = await applySchedule(undefined);

    expect(response.status).toBe(200);
    // Finds the workspace of each planned habit, to drop those of others.
    const accessCheck: RecordedQuery = {
      table: 'workspace_habits',
      action: 'select',
      columns: 'id, ws_id',
      filters: [['in', 'id', [H_OWN]]],
    };
    expectFenced(RUN_TABLES, [accessCheck]);

    // Any other read without the workspace is refused.
    await mocks.db.client
      .from('workspace_habits')
      .select('*')
      .in('id', [H_OWN]);
    expect(() => expectFenced(RUN_TABLES, [accessCheck])).toThrow();
  });

  it('status GET', async () => {
    signIn('app-session');
    expect((await getStatus()).status).toBe(200);
    expectFenced(['workspace_habits', 'workspace_scheduling_metadata']);
  });

  it('preview POST', async () => {
    signIn('app-session');
    expect((await postPreview()).status).toBe(200);
    expectFenced(RUN_TABLES);
  });
});

describe('schedule preview of encrypted events', () => {
  it('names an event it can read and only blocks the time of others', async () => {
    signIn('cookie');
    const stored = (id: string, title: string, hour: number) => {
      const { start_at, end_at } = previewEvent('task', id, hour);
      const row = { id, title, start_at, end_at, locked: true, color: 'BLUE' };
      return { ...row, ws_id: WS, is_encrypted: true };
    };
    mocks.db.tables.workspace_calendar_events = [
      stored(T_OWN, 'readable', 9),
      stored(T_ALLOWED, 'unreadable-text', 11),
    ];

    const response = await postPreview();

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('unreadable-text');
    expect(JSON.parse(text).lockedEvents).toEqual([
      expect.objectContaining({ id: T_OWN, title: 'Planning' }),
      expect.objectContaining({
        id: T_ALLOWED,
        title: '',
        start_at: previewEvent('task', T_ALLOWED, 11).start_at,
      }),
    ]);
  });
});

describe('schedule apply writes stay inside the workspace', () => {
  function existingTaskEvent(id: string, taskId: string, hour: number) {
    const event = previewEvent('task', taskId, hour);
    return {
      task_id: taskId,
      event_id: id,
      workspace_calendar_events: {
        id,
        title: 'old',
        start_at: event.start_at,
        end_at: event.end_at,
        locked: false,
        color: 'BLUE',
        is_encrypted: false,
        ws_id: WS,
      },
    };
  }
  const MOVED = '00000000-0000-4000-8000-0000000000e1';
  const ORPHAN = '00000000-0000-4000-8000-0000000000e2';
  const STRAY = '00000000-0000-4000-8000-0000000000e3';
  const PLANNED = {
    habitIds: new Set<string>(),
    taskIds: new Set([T_OWN, T_ALLOWED]),
  };

  it('fences the event update and the orphan cleanup by ws_id', async () => {
    const db = fakeSupabase({
      task_calendar_events: [
        existingTaskEvent(MOVED, T_OWN, 8),
        existingTaskEvent(ORPHAN, T_ALLOWED, 13),
      ],
      workspace_calendar_events: [
        { id: MOVED, ws_id: WS, locked: false },
        { id: ORPHAN, ws_id: WS, locked: false },
      ],
    });
    await createEventsFromPreview(
      db.client,
      WS,
      [previewEvent('task', T_OWN, 9)] as never,
      30,
      PLANNED
    );

    const [update] = writesTo(
      db.queries,
      'workspace_calendar_events',
      'update'
    );
    expect(update?.filters).toContainEqual(['eq', 'id', MOVED]);
    expect(update?.filters).toContainEqual(['eq', 'ws_id', WS]);
    const [eventDelete] = writesTo(
      db.queries,
      'workspace_calendar_events',
      'delete'
    );
    expect(eventDelete?.filters).toContainEqual(['eq', 'ws_id', WS]);
    expect(eventDelete?.filters).toContainEqual(['in', 'id', [ORPHAN]]);
    expect(db.tables.workspace_calendar_events?.map((row) => row.id)).toEqual([
      MOVED,
    ]);
    // The link rows go with the event (ON DELETE CASCADE).
    for (const table of ['habit_calendar_events', 'task_calendar_events']) {
      expect(writesTo(db.queries, table, 'delete')).toEqual([]);
    }
  });

  it('leaves an event that is not in the workspace and its links alone', async () => {
    const db = fakeSupabase({
      task_calendar_events: [
        existingTaskEvent(MOVED, T_OWN, 8),
        existingTaskEvent(STRAY, T_ALLOWED, 13),
      ],
      workspace_calendar_events: [
        { id: MOVED, ws_id: WS, locked: false },
        { id: STRAY, ws_id: FOREIGN, locked: false },
      ],
    });
    const response = await createEventsFromPreview(
      db.client,
      WS,
      [previewEvent('task', T_OWN, 9)] as never,
      30,
      PLANNED
    );

    for (const table of ['habit_calendar_events', 'task_calendar_events']) {
      expect(writesTo(db.queries, table, 'delete')).toEqual([]);
    }
    expect(db.tables.workspace_calendar_events?.map((row) => row.id)).toContain(
      STRAY
    );
    expect((await response.json()).deletedEventIds).toEqual([]);
    expect(
      db.tables.task_calendar_events?.map((row) => row.event_id)
    ).toContain(STRAY);
  });
});

describe('habit skip reads and writes name the workspace', () => {
  it('fences the list, the revoke and the upsert by ws_id', async () => {
    const db = fakeSupabase({});
    await listActiveHabitSkipDates(db.client as never, WS, [H_OWN], 'a', 'b');
    await revokeHabitSkip(db.client as never, WS, H_OWN, '2026-01-01');
    await upsertHabitSkip(db.client as never, {
      wsId: WS,
      habitId: H_OWN,
      occurrenceDate: '2026-01-01',
    });

    const [list, revoke, upsert] = db.queries;
    expect(list?.filters).toContainEqual(['eq', 'ws_id', WS]);
    expect(revoke?.action).toBe('update');
    expect(revoke?.filters).toContainEqual(['eq', 'ws_id', WS]);
    expect(upsert?.values).toMatchObject({ ws_id: WS, habit_id: H_OWN });
  });
});
