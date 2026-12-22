import {
  createAppSessionRefreshToken,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session';
import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  from: vi.fn(),
  membership: vi.fn(),
  rpc: vi.fn(),
  saveSource: vi.fn(),
  source: vi.fn(),
}));
// Session verification, audience rules and route code stay real. Only the
// database and provider edges are replaced.
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
  createClient: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => ({
    authError: null,
    user: null,
  })),
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  writeVerifiedSessionCacheForSubjects: vi.fn(),
}));
vi.mock('./infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) =>
    id === 'personal' ? '00000000-0000-4000-8000-000000001143' : id,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) =>
    id === 'personal' ? '00000000-0000-4000-8000-000000001143' : id,
}));
vi.mock('@/lib/calendar/source-resolver', () => ({
  getDefaultCalendarSource: mocks.source,
  resolveCalendarSource: vi.fn(),
  saveDefaultCalendarSource: mocks.saveSource,
}));
vi.mock('@/lib/calendar/event-source-colors', () => ({
  hydrateEventSourceColors: async ({ events }: { events: unknown[] }) => events,
}));
vi.mock('@/lib/calendar/invitations/invited-events-read', () => ({
  readInvitedEventsForPersonalCalendar: async () => [],
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventsFromStorage: async (events: unknown[]) => events,
  encryptEventForStorage: vi.fn(),
  getWorkspaceKey: vi.fn(),
}));

import * as categories from '@/app/api/v1/workspaces/[wsId]/calendar/categories/route';
import * as source from '@/app/api/v1/workspaces/[wsId]/calendar/default-source/route';
import * as event from '@/app/api/v1/workspaces/[wsId]/calendar/events/[eventId]/route';
import * as events from '@/app/api/v1/workspaces/[wsId]/calendar/events/route';
import * as calendars from '@/app/api/v1/workspaces/[wsId]/calendars/route';
import { refuseCliCalendarRead } from './cli-calendar-read';

const WS = '00000000-0000-4000-8000-000000001143';
const EVENT = '00000000-0000-4000-8000-000000001144';
const ACTOR = '00000000-0000-4000-8000-000000001145';
const OTHER = '00000000-0000-4000-8000-000000001146';
const SECRET = 'synthetic-calendar-cli-read-test-secret';
const signed = { secret: SECRET };

const appToken = (
  payload: Partial<Parameters<typeof createAppSessionToken>[0]>
) =>
  createAppSessionToken(
    { targetApp: 'platform', userId: ACTOR, ...payload },
    signed
  ).token;
const cliSession = (userId = ACTOR) => createCliAppSession({ userId }, signed);
const cliToken = () => cliSession().access.token;

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ eventId: string; wsId: string }> }
) => Promise<Response>;

const RANGE =
  '?start_at=2026-12-22T00%3A00%3A00.000Z&end_at=2026-12-23T00%3A00%3A00.000Z';
const READS: [string, string, Handler][] = [
  ['events list', `calendar/events${RANGE}`, events.GET as Handler],
  ['calendars list', 'calendars', calendars.GET as Handler],
  ['categories list', 'calendar/categories', categories.GET as Handler],
  ['sources list', 'calendar/default-source', source.GET as Handler],
];
const WRITES: [string, string, string, Handler][] = [
  ['events create', 'POST', 'calendar/events', events.POST as Handler],
  ['events update', 'PUT', `calendar/events/${EVENT}`, event.PUT as Handler],
  [
    'events delete',
    'DELETE',
    `calendar/events/${EVENT}`,
    event.DELETE as Handler,
  ],
  ['calendars create', 'POST', 'calendars', calendars.POST as Handler],
  ['calendars update', 'PATCH', 'calendars', calendars.PATCH as Handler],
  [
    'calendars delete',
    'DELETE',
    `calendars?id=${EVENT}`,
    calendars.DELETE as Handler,
  ],
  [
    'categories create',
    'POST',
    'calendar/categories',
    categories.POST as Handler,
  ],
  ['sources use', 'PATCH', 'calendar/default-source', source.PATCH as Handler],
];

function call(
  handler: Handler,
  path: string,
  token: string,
  {
    cookie,
    method = 'GET',
    wsId = WS,
  }: {
    cookie?: string;
    method?: string;
    wsId?: string;
  } = {}
) {
  return handler(
    new NextRequest(
      `https://calendar.example.invalid/api/v1/workspaces/${wsId}/${path}`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          ...(cookie ? { cookie: `tuturuuu_app_session=${cookie}` } : {}),
        },
        method,
        ...(['GET', 'HEAD'].includes(method) ? {} : { body: '{}' }),
      }
    ),
    { params: Promise.resolve({ eventId: EVENT, wsId }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', SECRET);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: [], error: null }),
  };
  for (const name of ['select', 'eq', 'lt', 'gt', 'order', 'limit'])
    query[name] = () => query;
  query.maybeSingle = async () => ({ data: { id: WS }, error: null });
  mocks.from.mockReturnValue(query);
  const client = {
    auth: {},
    from: mocks.from,
    rpc: mocks.rpc,
    schema: () => ({ from: mocks.from }),
  };
  mocks.admin.mockResolvedValue(client);
  mocks.membership.mockResolvedValue({ ok: true });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.source.mockResolvedValue({ defaultSource: null, options: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function expectNoData() {
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.source).not.toHaveBeenCalled();
  expect(mocks.saveSource).not.toHaveBeenCalled();
}

describe.each(READS)('CLI %s', (_, path, handler) => {
  it.each([WS, 'personal'])(
    'is accepted for a member with manage_calendar via %s',
    async (wsId) => {
      const response = await call(handler, path, cliToken(), { wsId });
      expect(response.status).toBe(200);
      expect(mocks.membership).toHaveBeenCalledWith(
        expect.objectContaining({ userId: ACTOR, wsId: WS })
      );
      expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
        p_permission: 'manage_calendar',
        p_user_id: ACTOR,
        p_ws_id: WS,
      });
    }
  );

  it('is refused for a non-member', async () => {
    mocks.membership.mockResolvedValue({
      error: 'membership_missing',
      ok: false,
    });
    expect((await call(handler, path, cliToken())).status).toBe(403);
    expectNoData();
  });

  it('is refused without the calendar permission', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await call(handler, path, cliToken())).status).toBe(403);
    expectNoData();
  });

  it('fails closed when the permission lookup fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await call(handler, path, cliToken())).status).toBe(500);
    expectNoData();
  });

  it.each([
    ['no CLI scope', () => appToken({ originApp: 'cli' })],
    [
      'a CLI scope from another origin',
      () => appToken({ originApp: 'web', scopes: ['cli:access'] }),
    ],
    ['a plain platform audience', () => appToken({ originApp: 'web' })],
    [
      'a CLI origin and scope for another app',
      () =>
        appToken({
          originApp: 'cli',
          scopes: ['cli:access'],
          targetApp: 'finance',
        }),
    ],
    ['another app audience', () => appToken({ targetApp: 'finance' })],
    ['a CLI refresh token', () => cliSession().refresh.token],
    [
      'an app refresh token',
      () =>
        createAppSessionRefreshToken(
          {
            originApp: 'cli',
            scopes: ['cli:access'],
            targetApp: 'platform',
            userId: ACTOR,
          },
          signed
        ).token,
    ],
    [
      'a wrong signature',
      () =>
        createCliAppSession({ userId: ACTOR }, { secret: `${SECRET}-other` })
          .access.token,
    ],
    [
      'an expired CLI token',
      () =>
        createCliAppSession(
          { userId: ACTOR },
          { now: new Date('2026-01-01T00:00:00Z'), secret: SECRET }
        ).access.token,
    ],
  ])('is refused with %s', async (_name, token) => {
    expect((await call(handler, path, token())).status).toBe(401);
    expect(mocks.membership).not.toHaveBeenCalled();
    expectNoData();
  });

  it('keeps the Calendar session when both are sent', async () => {
    const response = await call(handler, path, cliToken(), {
      cookie: appToken({ targetApp: 'calendar', userId: OTHER }),
    });
    expect(response.status).toBe(200);
    expect(mocks.membership).toHaveBeenCalledWith(
      expect.objectContaining({ userId: OTHER })
    );
  });

  it('refuses HEAD with a CLI token', async () => {
    const response = await call(handler, path, cliToken(), { method: 'HEAD' });
    expect(response.status).toBe(401);
    expectNoData();
  });
});

it('lists calendars for a member and reports the calendar permission', async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  const token = appToken({ targetApp: 'calendar' });
  const response = await call(calendars.GET as Handler, 'calendars', token);
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({ canManage: false });
});

it.each(READS.slice(2))(
  'does not add a permission check to a Calendar session on %s',
  async (_, path, handler) => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const token = appToken({ targetApp: 'calendar' });
    expect((await call(handler, path, token)).status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  }
);

it.each(WRITES)('refuses CLI %s', async (_, method, path, handler) => {
  expect((await call(handler, path, cliToken(), { method })).status).toBe(401);
  expect(mocks.membership).not.toHaveBeenCalled();
  expectNoData();
});

it('does not open other Calendar reads to the CLI', async () => {
  const response = await call(
    event.GET as Handler,
    `calendar/events/${EVENT}`,
    cliToken()
  );
  expect(response.status).toBe(401);
  expectNoData();
});

it('refuses a CLI read resolved to a different actor', async () => {
  const refusal = await refuseCliCalendarRead({
    cliRead: { userId: ACTOR },
    supabase: await mocks.admin(),
    userId: OTHER,
    wsId: WS,
  });
  expect(refusal?.status).toBe(401);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
