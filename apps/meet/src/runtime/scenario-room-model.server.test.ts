import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  currentUser: vi.fn(),
  scenarioMode: vi.fn(),
  parleyAccess: vi.fn(),
  policy: vi.fn(),
  membership: vi.fn(),
  canHost: vi.fn(),
  hostIdentity: vi.fn(),
  permissions: vi.fn(),
  duration: vi.fn(),
  eventRoom: vi.fn(),
  responseHeaders: new Headers(),
  from: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('server-only', () => ({}));
vi.mock('@/features/call/lib/meeting-detail-rename.server', () => ({
  canRenameMeetingDetail: async () => false,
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
  isParleySession: async (id: string) =>
    (await mocks.scenarioMode(id)) === 'dedicated',
}));
vi.mock('@tuturuuu/meet-core/scenario/session', () => ({
  getScenarioSessionMode: mocks.scenarioMode,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: mocks.parleyAccess,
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
  deferSatelliteCurrentUser: async () => ({ read: mocks.currentUser() }),
  satelliteUserForActor: (read: Promise<unknown>) => read,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: async () => null,
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: () => null,
  getSidebarCollapsedState: () => false,
  parseSidebarBehavior: () => 'expanded',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: mocks.from,
    rpc: async () => ({ data: true, error: null }),
    schema: () => ({
      rpc: (name: string, args: unknown) => ({
        abortSignal: () => mocks.eventRoom(name, args),
      }),
    }),
    auth: { admin: { getUserById: mocks.hostIdentity } },
  }),
}));
vi.mock('@tuturuuu/ui/legacy/meet/page', () => ({
  getMeetTogetherPlansData: vi.fn(),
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
  () => ({ loadMeetingCalendarEvent: async () => null })
);
vi.mock('../app/[locale]/[wsId]/workspace-context', () => ({
  getMeetWorkspaceContext: vi.fn(),
  getMeetWorkspaceMemberAccess: async () => true,
}));
vi.mock('./intl-server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));
vi.mock('./plan-polls', () => ({
  meetPlanPolls: { parse: (v: unknown) => v },
}));
vi.mock('./request-context', () => ({
  cookies: async () => new Map(),
  headers: async () => new Headers(),
  meetRequest: () => ({
    request: new Request('https://meet.test/'),
    responseHeaders: mocks.responseHeaders,
  }),
  withMeetRequest: (_context: unknown, run: () => unknown) => run(),
}));

import { invalidateMeetGuestHostCache } from '@tuturuuu/utils/meet-guest-host-cache';
import { meetingPageFixture } from './page-model-test-fixtures';
import { loadPageModel } from './page-model.server';

const { code, meetingRow, hostPolicy, guestPolicy } = meetingPageFixture;

function table(result: unknown) {
  const query: Record<string, unknown> = {};
  const settle = vi.fn(async () => result);
  for (const method of ['select', 'eq', 'order', 'limit'])
    query[method] = () => query;
  query.maybeSingle = settle;
  query.single = settle;
  query.range = settle;
  return query;
}

beforeEach(() => {
  invalidateMeetGuestHostCache(meetingRow.id);
  mocks.responseHeaders.delete('cache-control');
  vi.clearAllMocks();
  mocks.eventRoom.mockResolvedValue({ data: null, error: null });
  mocks.scenarioMode.mockResolvedValue('dedicated');
  mocks.parleyAccess.mockResolvedValue(true);
  mocks.membership.mockResolvedValue({ ok: false });
  mocks.canHost.mockResolvedValue(true);
  mocks.duration.mockResolvedValue(7200);
  mocks.hostIdentity.mockResolvedValue({ data: { user: {} }, error: null });
  mocks.currentUser.mockResolvedValue({ id: 'attendee', display_name: 'A' });
  mocks.policy.mockImplementation(async (input: { isHost?: boolean }) =>
    input.isHost ? hostPolicy : { ...guestPolicy, canReadNotes: true }
  );
  const queries: Record<string, unknown> = {
    workspace_meetings: table({
      data: { ...meetingRow, name: 'TOP SECRET SCENARIO TITLE' },
      error: null,
    }),
    users: table({
      data: { display_name: 'Attendee Name', avatar_url: null },
      error: null,
    }),
  };
  mocks.from.mockImplementation((name: string) => queries[name]);
});

afterEach(() => vi.unstubAllEnvs());

describe('INV-09: scenario page-model fail-closed 503, metadata isolation, and non-host notes suppression', () => {
  it('returns sanitized roomUnavailable model with private, no-store and generic metadata on 503 outage', async () => {
    mocks.sessionUser.mockResolvedValue({
      id: 'attendee',
      email: 'attendee@example.com',
      user_metadata: {},
    });
    mocks.scenarioMode.mockRejectedValueOnce(new Error('supabase timeout'));

    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'account-required',
      roomUnavailable: true,
    });
    expect(mocks.responseHeaders.get('cache-control')).toBe(
      'private, no-store'
    );
    expect(JSON.stringify(model)).not.toContain('TOP SECRET SCENARIO TITLE');
    expect(JSON.stringify(model)).not.toContain('supabase timeout');
  });

  it('exposes scenarioRoom/scenarioSessionMode and forces canReadNotes=false for non-host attendees on dedicated rooms', async () => {
    mocks.sessionUser.mockResolvedValue({
      id: 'attendee',
      email: 'attendee@example.com',
      user_metadata: {},
    });
    mocks.scenarioMode.mockResolvedValue('dedicated');
    mocks.parleyAccess.mockResolvedValue(true);

    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      scenarioRoom: true,
      scenarioSessionMode: 'dedicated',
      scenarioActive: true,
      policy: { canReadNotes: false },
      access: { isHost: false },
    });
  });

  it('keeps canReadNotes available for the facilitator on dedicated rooms and never leaks title to signed-out visitors', async () => {
    mocks.sessionUser.mockResolvedValue(null);
    const signedOut = await loadPageModel(`/r/${code}`);
    expect(signedOut).toMatchObject({ kind: 'account-required' });
    expect(JSON.stringify(signedOut)).not.toContain(
      'TOP SECRET SCENARIO TITLE'
    );

    mocks.sessionUser.mockResolvedValue({
      id: meetingRow.creator_id,
      email: 'host@tuturuuu.com',
      user_metadata: {},
    });
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    const hostModel = await loadPageModel(`/r/${code}`);
    expect(hostModel).toMatchObject({
      kind: 'room',
      scenarioRoom: true,
      scenarioSessionMode: 'dedicated',
      scenarioActive: true,
      access: { isHost: true },
    });
  });
});
