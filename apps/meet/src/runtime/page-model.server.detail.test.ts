import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Ended meeting detail access and the deferred workspace profile, with the same mocked storage as
// `page-model.server.test.ts`.

// Loader round trips: real access and preview logic over mocked storage, pinning
// access outcomes and how many times each backing read runs per page load.
const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  legacyPlans: vi.fn(),
  currentUser: vi.fn(),
  invitation: vi.fn(),
  workspaceContext: vi.fn(),
  memberAccess: vi.fn(async () => true),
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
vi.mock('@tuturuuu/satellite/auth', async () => ({
  getSatelliteAppSessionUser: mocks.sessionUser,
  getSatelliteCurrentUser: mocks.currentUser,
  deferSatelliteCurrentUser: async () => ({
    read: Promise.resolve(mocks.currentUser()).then((user) => ({
      user,
      profileRead: true,
    })),
  }),
  satelliteUserForActor: (
    await vi.importActual<typeof import('@tuturuuu/satellite/auth-request')>(
      '@tuturuuu/satellite/auth-request'
    )
  ).satelliteUserForActor,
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
  getMeetWorkspaceMemberAccess: mocks.memberAccess,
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

const { meetingId, meetingRow } = meetingPageFixture;
const { guestPolicy, hostPolicy } = meetingPageFixture;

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

function signIn(id: string | null) {
  mocks.sessionUser.mockResolvedValue(
    id ? { id, email: `${id}@example.com`, user_metadata: {} } : null
  );
}

beforeEach(() => {
  invalidateMeetGuestHostCache(meetingRow.id);
  mocks.responseHeaders.delete('cache-control');
  vi.clearAllMocks();
  mocks.tables = {};
  mocks.eventRoom.mockResolvedValue({ data: null, error: null });
  const queries: Record<string, unknown> = {
    workspace_meetings: table('workspace_meetings', {
      data: meetingRow,
      error: null,
    }),
    users: table('users', {
      data: { display_name: 'Saved name', avatar_url: null },
      error: null,
    }),
  };
  mocks.from.mockImplementation((name: string) => queries[name]);
  mocks.isParleySession.mockResolvedValue(false);
  mocks.policy.mockImplementation(async (input: { isHost?: boolean }) =>
    input.isHost ? hostPolicy : guestPolicy
  );
  mocks.membership.mockResolvedValue({ ok: false });
  mocks.canHost.mockResolvedValue(true);
  mocks.hostIdentity.mockResolvedValue({ data: { user: {} }, error: null });
  mocks.currentUser.mockResolvedValue({ id: 'member', display_name: 'M' });
  mocks.invitation.mockResolvedValue(null);
  mocks.workspaceContext.mockResolvedValue({
    user: { id: 'member', email: 'member@example.com' },
    workspace: { id: 'workspace', personal: false, joined: true },
    workspaceSlug: 'workspace',
    wsId: 'workspace',
  });
  mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
  mocks.calendarEvent.mockResolvedValue({ id: 'event', start_at: 'soon' });
  mocks.duration.mockResolvedValue(3600);
});
afterEach(() => vi.unstubAllEnvs());

describe('ended meeting detail', () => {
  it('returns the ended detail without calendar or duration data', async () => {
    signIn('member');
    mocks.canRename.mockResolvedValue(false);
    const endedPolicy = { ...guestPolicy, ended: true };
    mocks.policy.mockResolvedValue(endedPolicy);
    mocks.permissions.mockRejectedValue(new Error('permissions down'));
    const model = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(model).toMatchObject({
      kind: 'meeting',
      detail: {
        kind: 'ended',
        isHost: false,
        policy: endedPolicy,
        canRename: false,
      },
    });
    if (model.kind !== 'meeting') throw new Error('expected a meeting');
    expect(model.detail).not.toHaveProperty('calendarEvent');
  });

  it('gives a workspace GUEST no workspace links and only shared recordings', async () => {
    signIn('member');
    mocks.canRename.mockResolvedValue(false);
    mocks.memberAccess.mockResolvedValueOnce(false);
    mocks.policy.mockResolvedValue({
      ...guestPolicy,
      ended: true,
      canReadRecordings: false,
      memberCanReadRecordings: true,
    });
    const model = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(model).toMatchObject({
      kind: 'meeting',
      detail: { canReadWorkspace: false, canReadRecordings: false },
    });

    mocks.memberAccess.mockResolvedValueOnce(true);
    const member = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(member).toMatchObject({
      kind: 'meeting',
      detail: { canReadWorkspace: true, canReadRecordings: true },
    });
  });

  it('treats a creator who is no longer a MEMBER as an attendee', async () => {
    signIn('host');
    mocks.canRename.mockResolvedValue(false);
    mocks.workspaceContext.mockResolvedValue({
      user: { id: 'host', email: 'host@example.com' },
      workspace: { id: 'workspace', personal: false, joined: true },
      workspaceSlug: 'workspace',
      wsId: 'workspace',
    });
    mocks.memberAccess.mockResolvedValue(false);
    mocks.policy.mockImplementation(async (input: { isHost?: boolean }) => ({
      ...(input.isHost ? hostPolicy : guestPolicy),
      ended: true,
    }));
    const model = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(mocks.policy).toHaveBeenCalledWith(
      expect.objectContaining({ isHost: false })
    );
    expect(model).toMatchObject({
      kind: 'meeting',
      detail: { isHost: false, canReadWorkspace: false },
    });
  });
});

describe('the profile of a workspace page', () => {
  it('drops a profile that belongs to another identity', async () => {
    signIn('member');
    mocks.currentUser.mockResolvedValue({ id: 'other', display_name: 'O' });
    const model = await loadPageModel('/workspace/meetings');
    if (model.kind !== 'meetings') throw new Error('expected meetings');
    expect(model.workspace.user).toEqual({ id: 'member' });
    await expect(model.workspace.profile).resolves.toEqual({
      user: null,
      profileRead: false,
    });
  });

  it('sends the page while the profile is pending, but not before access', async () => {
    signIn('member');
    mocks.currentUser.mockReturnValue(new Promise(() => {}));
    const access = Promise.withResolvers<unknown>();
    mocks.workspaceContext.mockReturnValue(access.promise);
    const settled = vi.fn();
    const page = loadPageModel('/workspace/meetings');
    page.then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    access.resolve({
      user: { id: 'member' },
      workspace: { id: 'workspace', personal: false, joined: true },
      workspaceSlug: 'workspace',
      wsId: 'workspace',
    });
    await expect(page).resolves.toMatchObject({ kind: 'meetings' });
  });
});
