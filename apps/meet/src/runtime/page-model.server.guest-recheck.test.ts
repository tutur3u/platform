import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The guest cookie name from `guest-session.ts`.
const MEET_GUEST_COOKIE = vi.hoisted(() => '__Host-meet-guest');

/**
 * Room page loads for an unverified guest. The real guest access, risk
 * assessment, reputation resolver and block lookup run on top of mocked
 * storage, so these pin how many backend lookup sets a burst of page loads
 * costs and that a block or a missing trusted client IP still ends access.
 */
const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  legacyPlans: vi.fn(),
  currentUser: vi.fn(),
  invitation: vi.fn(),
  workspaceContext: vi.fn(),
  isParleySession: vi.fn(),
  policy: vi.fn(),
  membership: vi.fn(),
  canHost: vi.fn(),
  hostIdentity: vi.fn(),
  permissions: vi.fn(),
  calendarEvent: vi.fn(),
  duration: vi.fn(),
  canRename: vi.fn(),
  eventRoom: vi.fn(),
  responseHeaders: new Headers(),
  tables: {} as Record<string, ReturnType<typeof vi.fn>>,
  from: vi.fn(),
  rpc: vi.fn(),
  proxyBlock: vi.fn(),
  cookie: '',
  requestHeaders: new Headers(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('server-only', () => ({}));
vi.mock('@/features/call/lib/meeting-detail-rename.server', () => ({
  canRenameMeetingDetail: mocks.canRename,
}));
vi.mock(
  '@tuturuuu/meet-core/features/live-assistant/server/room-mira-evidence',
  () => ({
    readMiraBoxTickedByDefaultForMeeting: async () => false,
    readOpenMiraAcceptanceRevision: async () => 0,
  })
);
vi.mock('@tanstack/react-router', () => ({
  notFound: () => ({ notFound: true }),
  redirect: (options: { href: string }) => ({ redirect: options.href }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetPlanSnapshot: vi.fn(),
  InternalApiError: class extends Error {},
  withForwardedInternalApiAuth: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: mocks.isParleySession,
}));
vi.mock('@tuturuuu/meet-core/scenario/session', () => ({
  getScenarioSessionMode: async (id: string) =>
    (await mocks.isParleySession(id)) ? 'dedicated' : null,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: mocks.policy,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-duration', () => ({
  getHostMeetingDurationSeconds: mocks.duration,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.sessionUser,
  getSatelliteCurrentUser: mocks.currentUser,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: mocks.invitation,
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: () => null,
  getSidebarCollapsedState: () => false,
  parseSidebarBehavior: () => 'expanded',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: mocks.from,
    rpc: mocks.rpc,
    schema: () => ({
      rpc: (name: string, args: unknown) => ({
        abortSignal: () => mocks.eventRoom(name, args),
      }),
    }),
    auth: { admin: { getUserById: mocks.hostIdentity } },
  }),
}));
vi.mock('@tuturuuu/ui/legacy/meet/page', () => ({
  getMeetTogetherPlansData: mocks.legacyPlans,
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: mocks.canHost,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('../app/[locale]/(auth)/login/page', () => ({ default: vi.fn() }));
vi.mock(
  '../app/[locale]/[wsId]/meetings/[meetingId]/meeting-calendar-event',
  () => ({ loadMeetingCalendarEvent: mocks.calendarEvent })
);
vi.mock('../app/[locale]/[wsId]/workspace-context', () => ({
  getMeetWorkspaceContext: mocks.workspaceContext,
}));
vi.mock('./intl-server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));
vi.mock('./plan-polls', () => ({
  meetPlanPolls: { parse: (v: unknown) => v },
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/abuse-protection/edge')
  >()),
  hasRequiredProxyIpBlock: mocks.proxyBlock,
}));
vi.mock('./request-context', () => ({
  cookies: async () => new Map([[MEET_GUEST_COOKIE, { value: mocks.cookie }]]),
  headers: async () => mocks.requestHeaders,
  meetRequest: () => ({
    request: new Request('https://meet.test/'),
    responseHeaders: mocks.responseHeaders,
  }),
  withMeetRequest: (_context: unknown, run: () => unknown) => run(),
}));

import { signMeetGuestSession } from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { invalidateMeetGuestHostCache } from '@tuturuuu/utils/meet-guest-host-cache';
import { meetingPageFixture } from './page-model-test-fixtures';
import { loadPageModel } from './page-model.server';

const { code, meetingId, meetingRow } = meetingPageFixture;
const { guestHostPolicy } = meetingPageFixture;

function table(name: string, result: unknown) {
  const query: Record<string, unknown> = {};
  const settle = vi.fn(async () => result);
  for (const method of ['select', 'eq', 'order', 'limit'])
    query[method] = () => query;
  query.maybeSingle = settle;
  query.single = settle;
  query.range = settle;
  mocks.tables[name] = settle;
  return query;
}

const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const trust = (limitMode: string) => ({
  data: [
    {
      tier: 'standard',
      trust_multiplier: 1,
      decision_source: 'override',
      subject_key: 'ip:203.0.113.4',
      limit_mode: limitMode,
    },
  ],
  error: null,
});
let limitMode = 'inherit_multiplier';
// The per-network window outlives a test, so each test uses its own client.
let client = 0;
const calls = (name: string) =>
  mocks.rpc.mock.calls.filter(([called]) => called === name).length;

beforeEach(async () => {
  invalidateMeetGuestHostCache(meetingRow.id);
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key');
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
  vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
  limitMode = 'inherit_multiplier';
  mocks.tables = {};
  mocks.eventRoom.mockResolvedValue({ data: null, error: null });
  const queries: Record<string, unknown> = {
    workspace_meetings: table('workspace_meetings', {
      data: { ...meetingRow, ws_id: '22222222-2222-4222-8222-222222222222' },
      error: null,
    }),
  };
  mocks.from.mockImplementation((name: string) => queries[name]);
  mocks.rpc.mockImplementation(async (name: string) =>
    name === 'get_rate_limit_trust_decision'
      ? trust(limitMode)
      : name === 'get_active_ip_block'
        ? { data: [], error: null }
        : { data: true, error: null }
  );
  mocks.proxyBlock.mockResolvedValue(false);
  // The realtime guest removal status: not removed.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ blocked: false }))
  );
  mocks.sessionUser.mockResolvedValue(null);
  mocks.isParleySession.mockResolvedValue(false);
  mocks.policy.mockResolvedValue(guestHostPolicy);
  mocks.canHost.mockResolvedValue(true);
  mocks.hostIdentity.mockResolvedValue({ data: { user: {} }, error: null });
  mocks.duration.mockResolvedValue(3600);
  mocks.cookie = await signMeetGuestSession(
    {
      // A fresh session per test, so no recheck window carries over.
      guestId: crypto.randomUUID(),
      meetingId,
      displayName: 'Lan',
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    'meet-local-development-token-secret'
  );
  client += 1;
  mocks.requestHeaders = new Headers({
    'cf-connecting-ip': `203.0.113.${client}`,
    'user-agent': SAFARI,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('room page loads for an unverified guest', () => {
  it('cost one backend lookup set per session within the recheck window', async () => {
    for (let load = 0; load < 5; load++)
      await expect(loadPageModel(`/r/${code}`)).resolves.toMatchObject({
        kind: 'room',
        access: { guest: true, admission: 'lobby' },
      });
    expect(calls('get_rate_limit_trust_decision')).toBe(1);
    expect(calls('get_active_ip_block')).toBe(1);
    expect(mocks.proxyBlock).toHaveBeenCalledTimes(1);
  });

  it('end access once a block is seen after the 60s window', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    await loadPageModel(`/r/${code}`);
    limitMode = 'blocked';
    now.mockReturnValue(start + 59_999);
    await expect(loadPageModel(`/r/${code}`)).resolves.toMatchObject({
      kind: 'room',
    });
    expect(calls('get_rate_limit_trust_decision')).toBe(1);
    now.mockReturnValue(start + 60_000);
    await expect(loadPageModel(`/r/${code}`)).resolves.toMatchObject({
      kind: 'guest-join',
    });
    expect(calls('get_rate_limit_trust_decision')).toBe(2);
  });

  it('end access for a network blocked by the proxy', async () => {
    mocks.proxyBlock.mockResolvedValue(true);
    await expect(loadPageModel(`/r/${code}`)).resolves.toMatchObject({
      kind: 'guest-join',
    });
  });

  it('end access without a trusted client IP before any lookup', async () => {
    mocks.requestHeaders = new Headers({ 'user-agent': SAFARI });
    await expect(loadPageModel(`/r/${code}`)).resolves.toMatchObject({
      kind: 'guest-join',
    });
    expect(calls('get_rate_limit_trust_decision')).toBe(0);
    expect(calls('get_active_ip_block')).toBe(0);
  });
});
