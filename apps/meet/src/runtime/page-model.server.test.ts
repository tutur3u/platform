import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Loader round trips. The real call-access and public-preview logic run on top
 * of mocked storage, so these pin both the access outcomes and how many times
 * each backing read happens per page load.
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
  eventRoom: vi.fn(),
  responseHeaders: new Headers(),
  tables: {} as Record<string, ReturnType<typeof vi.fn>>,
  from: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('server-only', () => ({}));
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

import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { invalidateMeetGuestHostCache } from '@tuturuuu/utils/meet-guest-host-cache';
import { loadPageModel } from './page-model.server';

const meetingId = '00000000-0000-4000-8000-000000000001';
const code = encodeRoomCode(meetingId);
const meetingRow = {
  id: meetingId,
  name: 'Weekly sync',
  creator_id: 'host',
  ws_id: 'workspace',
  time: '2026-11-02T09:00:00Z',
  workspaces: { personal: false },
};
const hostPolicy = {
  canReadNotes: true,
  ended: false,
  lifecycleVersion: 1,
  settings: { shareNotes: false, publicLinkPreview: true },
};
const guestPolicy = { canReadNotes: false, ended: false, lifecycleVersion: 1 };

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

function reads(name: string) {
  return mocks.tables[name]?.mock.calls.length ?? 0;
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

describe('room page', () => {
  it('shows a signed-out visitor the public invite after one read of each source', async () => {
    signIn(null);
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'public-invite',
      publicInvite: {
        title: 'Weekly sync',
        scheduledAt: '2026-11-02T09:00:00Z',
        ended: false,
      },
      returnTo: `/r/${code}`,
      meta: { title: 'Weekly sync | Tuturuuu Meet', indexable: false },
    });
    expect(model).not.toHaveProperty('info');
    expect(reads('workspace_meetings')).toBe(1);
    expect(mocks.isParleySession).toHaveBeenCalledTimes(1);
    expect(mocks.policy).toHaveBeenCalledTimes(1);
    expect(mocks.policy).toHaveBeenCalledWith({
      meetingId,
      wsId: 'workspace',
      userId: 'host',
      isHost: true,
    });
  });

  it('shows a generic sign-in document when the preview is private', async () => {
    signIn(null);
    mocks.policy.mockResolvedValue({ ...hostPolicy, settings: {} });
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'account-required',
      returnTo: `/r/${code}`,
      meta: {
        title: 'Join a meeting | Tuturuuu Meet',
        description: 'Join a meeting on Tuturuuu Meet.',
        indexable: false,
      },
    });
    expect(JSON.stringify(model)).not.toContain('Weekly sync');
  });

  it('holds a signed-in guest in the lobby with their own policy', async () => {
    signIn('guest');
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      meta: { title: 'Weekly sync | Tuturuuu Meet', indexable: false },
      policy: guestPolicy,
      access: {
        user: { id: 'guest' },
        meeting: { id: meetingId, name: 'Weekly sync', ws_id: 'workspace' },
        isHost: false,
        admission: 'lobby',
        canReadWorkspace: false,
        displayName: 'Saved name',
      },
    });
    if (model.kind !== 'room') throw new Error('expected a room');
    expect(model.access.user).toEqual({ id: 'guest' });
    expect(model.access.meeting).toEqual({
      id: meetingId,
      name: 'Weekly sync',
      ws_id: 'workspace',
    });
    expect(reads('workspace_meetings')).toBe(1);
    expect(mocks.isParleySession).toHaveBeenCalledTimes(1);
    expect(mocks.membership).toHaveBeenCalledTimes(1);
    expect(mocks.policy).toHaveBeenCalledTimes(2);
    expect(mocks.policy).toHaveBeenCalledWith({
      meetingId,
      wsId: 'workspace',
      userId: 'guest',
      isHost: false,
    });
  });

  it('uses event admission for the call and honors the global switch', async () => {
    const wsId = '00000000-0000-4000-8000-000000000002';
    const hostId = '00000000-0000-4000-8000-000000000003';
    const guestId = '00000000-0000-4000-8000-000000000004';
    const event: EventRoomRow = {
      id: '00000000-0000-4000-8000-000000000005',
      ws_id: wsId,
      slug: 'team-event',
      short_slug: 'team-event',
      meeting_id: meetingId,
      title: 'Team event',
      host_ids: [hostId],
      co_host_ids: [],
      allowlist_user_ids: [guestId],
      access_mode: 'allowlist',
      waiting_room: true,
      recording: false,
      transcription: false,
      mira: false,
      pinned_qr: false,
      default_activities: [],
      capacity: 100,
      enabled: true,
      archived_at: null,
      deleted_at: null,
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
      created_by: hostId,
      updated_by: hostId,
    };
    mocks.tables.workspace_meetings?.mockResolvedValue({
      data: { ...meetingRow, ws_id: wsId, creator_id: hostId },
      error: null,
    });
    mocks.eventRoom.mockResolvedValue({ data: event, error: null });
    signIn(guestId);
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');

    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      access: { admission: 'lobby', canReadWorkspace: false },
    });
    expect(model).not.toHaveProperty('access.eventRoom');
    expect(mocks.eventRoom).toHaveBeenCalledWith('meet_event_rooms_read', {
      p_meeting_id: meetingId,
    });
    expect(mocks.membership).not.toHaveBeenCalled();

    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
    await expect(loadPageModel(`/r/${code}`)).rejects.toMatchObject({
      status: 503,
      code: 'feature_disabled',
    });
  });

  it('admits a workspace member who is not the host', async () => {
    signIn('member');
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      policy: guestPolicy,
      access: { isHost: false, admission: 'open', canReadWorkspace: true },
    });
    expect(mocks.hostIdentity).not.toHaveBeenCalled();
    expect(mocks.policy).toHaveBeenCalledTimes(2);
  });

  it('reads the room policy once when the host opens their own room', async () => {
    signIn('host');
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      meta: { title: 'Weekly sync | Tuturuuu Meet', indexable: false },
      policy: hostPolicy,
      access: { isHost: true, admission: 'open', canReadWorkspace: true },
    });
    expect(reads('workspace_meetings')).toBe(1);
    expect(mocks.isParleySession).toHaveBeenCalledTimes(1);
    expect(mocks.policy).toHaveBeenCalledTimes(1);
    expect(mocks.policy).toHaveBeenCalledWith({
      meetingId,
      wsId: 'workspace',
      userId: 'host',
      isHost: true,
    });
  });

  it('passes the guest whiteboard switch to the room, off by default', async () => {
    signIn('host');
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    const previous = process.env.MEET_GUEST_WHITEBOARD;
    try {
      delete process.env.MEET_GUEST_WHITEBOARD;
      expect(await loadPageModel(`/r/${code}`)).toMatchObject({
        kind: 'room',
        guestWhiteboard: false,
      });
      process.env.MEET_GUEST_WHITEBOARD = 'true';
      expect(await loadPageModel(`/r/${code}`)).toMatchObject({
        kind: 'room',
        guestWhiteboard: true,
      });
    } finally {
      if (previous === undefined) delete process.env.MEET_GUEST_WHITEBOARD;
      else process.env.MEET_GUEST_WHITEBOARD = previous;
    }
  });

  it('keeps the host private meta when public previews are off', async () => {
    signIn('host');
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    const privatePolicy = { ...hostPolicy, settings: { shareNotes: false } };
    mocks.policy.mockResolvedValue(privatePolicy);
    const model = await loadPageModel(`/r/${code}`);
    expect(model).toMatchObject({
      kind: 'room',
      policy: privatePolicy,
      meta: { title: 'Join a meeting | Tuturuuu Meet', indexable: false },
    });
  });

  it('hides the room from a guest whose host cannot invite guests', async () => {
    signIn('guest');
    mocks.canHost.mockResolvedValue(false);
    await expect(loadPageModel(`/r/${code}`)).rejects.toEqual({
      notFound: true,
    });
    expect(reads('workspace_meetings')).toBe(1);
  });

  it('hides a host who is no longer a workspace member', async () => {
    signIn('host');
    await expect(loadPageModel(`/r/${code}`)).rejects.toEqual({
      notFound: true,
    });
  });

  it('hides a Parley session from Meet without a public preview', async () => {
    signIn('guest');
    mocks.isParleySession.mockResolvedValue(true);
    await expect(loadPageModel(`/r/${code}`)).rejects.toEqual({
      notFound: true,
    });
    expect(mocks.isParleySession).toHaveBeenCalledTimes(1);
    expect(mocks.policy).not.toHaveBeenCalled();
  });

  it('fails the room when the viewer policy read fails', async () => {
    signIn('guest');
    mocks.policy.mockImplementation(async (input: { isHost?: boolean }) => {
      if (input.isHost) return hostPolicy;
      throw new Error('meet_room_policy_unavailable');
    });
    await expect(loadPageModel(`/r/${code}`)).rejects.toThrow(
      'meet_room_policy_unavailable'
    );
  });
});

describe('workspace pages', () => {
  it('skips the staff check and hides the badge for an external account', async () => {
    signIn('member');
    await expect(loadPageModel('/verify-token')).resolves.toMatchObject({
      showVersionBadge: false,
    });
    expect(mocks.hostIdentity).not.toHaveBeenCalled();
  });

  it('allows verified staff with a signed app session to use the badge', async () => {
    mocks.sessionUser.mockResolvedValue({
      id: 'member',
      email: 'staff@tuturuuu.com',
    });
    const verified = {
      id: 'member',
      email: 'staff@tuturuuu.com',
      email_confirmed_at: '2026-11-01T00:00:00Z',
      identities: [{ provider: 'email', identity_data: {} }],
    };
    for (const identity of [
      null,
      { ...verified, id: 'another-user' },
      { ...verified, email_confirmed_at: undefined },
      { ...verified, app_metadata: { qa_test: true } },
    ]) {
      mocks.hostIdentity.mockResolvedValueOnce({
        data: { user: identity },
        error: null,
      });
      await expect(loadPageModel('/verify-token')).resolves.toMatchObject({
        showVersionBadge: false,
      });
    }
    mocks.hostIdentity.mockRejectedValueOnce(new Error('Auth unavailable'));
    await expect(loadPageModel('/verify-token')).resolves.toMatchObject({
      showVersionBadge: false,
    });
    mocks.hostIdentity.mockResolvedValueOnce({
      data: { user: verified },
      error: null,
    });
    await expect(loadPageModel('/verify-token')).resolves.toMatchObject({
      showVersionBadge: true,
    });
    expect(mocks.hostIdentity.mock.calls.every(([id]) => id === 'member')).toBe(
      true
    );
  });

  it('shows a pending invitation instead of the workspace', async () => {
    signIn('member');
    mocks.invitation.mockResolvedValue({ id: 'invite' });
    mocks.workspaceContext.mockRejectedValue({ redirect: '/' });
    const model = await loadPageModel('/workspace/meetings');
    expect(model).toMatchObject({
      kind: 'workspace-invitation',
      workspace: { kind: 'invitation', invitation: { id: 'invite' } },
    });
    expect(mocks.invitation).toHaveBeenCalledTimes(1);
  });

  it('opens Meet defaults only for workspace settings managers', async () => {
    signIn('member');
    const model = await loadPageModel('/workspace/settings');
    expect(model).toMatchObject({
      kind: 'meet-settings',
      workspace: { wsId: 'workspace', canManageMeetSettings: true },
    });
    expect(model).not.toHaveProperty('workspace.permissions');
    mocks.permissions.mockResolvedValue({
      withoutPermission: (permission: string) =>
        permission === 'manage_workspace_settings',
    });
    await expect(loadPageModel('/workspace/settings')).rejects.toBeTruthy();
    await expect(loadPageModel('/workspace/meetings')).resolves.toMatchObject({
      workspace: { canManageMeetSettings: false },
    });
    // A failed permissions read hides the page instead of failing the shell.
    mocks.permissions.mockRejectedValue(new Error('permissions down'));
    await expect(loadPageModel('/workspace/meetings')).resolves.toMatchObject({
      workspace: { canManageMeetSettings: false },
    });
    await expect(
      loadPageModel('/workspace/settings/extra')
    ).rejects.toBeTruthy();
  });

  it('renders personal meetings without an invitation lookup', async () => {
    signIn('member');
    mocks.invitation.mockRejectedValue(new Error('Invite service unavailable'));

    const model = await loadPageModel('/personal/meetings');
    expect(model).toMatchObject({ kind: 'meetings' });
    expect(mocks.workspaceContext).toHaveBeenCalledWith('personal');
    expect(mocks.currentUser).toHaveBeenCalledWith('meet');
    expect(mocks.invitation).not.toHaveBeenCalled();
  });

  it('renders the authorized list shell without loading unused schedule data', async () => {
    signIn('member');
    mocks.from.mockImplementation(() => {
      throw new Error('Schedule storage unavailable');
    });
    const model = await loadPageModel('/workspace/meetings?search=weekly');
    expect(model).toMatchObject({
      kind: 'meetings',
      paging: { search: 'weekly' },
      hosting: { canCreate: true, unavailable: false },
      workspace: {
        kind: 'workspace',
        wsId: 'workspace',
        user: { id: 'member' },
        profile: { id: 'member', display_name: 'M' },
      },
    });
    expect(mocks.invitation).toHaveBeenCalledTimes(1);
    expect(mocks.workspaceContext).toHaveBeenCalledTimes(1);
    expect(mocks.currentUser).toHaveBeenCalledTimes(1);
    expect(mocks.hostIdentity).toHaveBeenCalledTimes(1);
    expect(mocks.canHost).toHaveBeenCalledTimes(1);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(model).not.toHaveProperty('schedule');
  });

  it('keeps a non-member out when there is no invitation', async () => {
    signIn('outsider');
    mocks.workspaceContext.mockRejectedValue({ redirect: '/' });
    await expect(loadPageModel('/workspace/meetings')).rejects.toEqual({
      redirect: '/',
    });
  });

  it('loads an active meeting detail with every lookup once', async () => {
    signIn('member');
    const model = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(model).toMatchObject({
      kind: 'meeting',
      detail: {
        kind: 'active',
        isHost: false,
        policy: guestPolicy,
        calendarEvent: { id: 'event', start_at: 'soon' },
        durationSeconds: 3600,
      },
    });
    expect(mocks.policy).toHaveBeenCalledTimes(1);
    expect(mocks.permissions).toHaveBeenCalledTimes(1);
    expect(mocks.calendarEvent).toHaveBeenCalledTimes(1);
    expect(mocks.duration).toHaveBeenCalledTimes(1);
    expect(mocks.duration).toHaveBeenCalledWith('host');
  });

  it('returns the ended detail without calendar or duration data', async () => {
    signIn('member');
    const endedPolicy = { ...guestPolicy, ended: true };
    mocks.policy.mockResolvedValue(endedPolicy);
    mocks.permissions.mockRejectedValue(new Error('permissions down'));
    const model = await loadPageModel(`/workspace/meetings/${meetingId}`);
    expect(model).toMatchObject({
      kind: 'meeting',
      detail: { kind: 'ended', isHost: false, policy: endedPolicy },
    });
    if (model.kind !== 'meeting') throw new Error('expected a meeting');
    expect(model.detail).not.toHaveProperty('calendarEvent');
  });

  it('reports a policy failure before a permissions failure', async () => {
    signIn('member');
    mocks.policy.mockRejectedValue(new Error('policy down'));
    mocks.permissions.mockRejectedValue(new Error('permissions down'));
    await expect(
      loadPageModel(`/workspace/meetings/${meetingId}`)
    ).rejects.toThrow('policy down');
  });

  it('reports a permissions failure before a duration failure', async () => {
    signIn('member');
    mocks.permissions.mockRejectedValue(new Error('permissions down'));
    mocks.duration.mockRejectedValue(new Error('duration down'));
    await expect(
      loadPageModel(`/workspace/meetings/${meetingId}`)
    ).rejects.toThrow('permissions down');
  });
});

describe('Meet entry', () => {
  it('renders the anonymous plans landing without consulting the legacy loader', async () => {
    signIn(null);
    const plans = { data: [], totalCount: 0, user: null };
    mocks.legacyPlans.mockResolvedValue(plans);

    await expect(loadPageModel('/?page=2')).resolves.toMatchObject({
      kind: 'public-plans',
      paging: { page: 2, pageSize: 9 },
      plans,
    });
    expect(mocks.legacyPlans).not.toHaveBeenCalled();
  });

  it('sends a signed-in visitor directly to their personal meetings', async () => {
    signIn('member');

    await expect(loadPageModel('/')).rejects.toEqual({
      redirect: '/personal/meetings',
    });
    expect(mocks.legacyPlans).not.toHaveBeenCalled();
  });
});

describe('signed-in document caching', () => {
  it('marks the response private and no-store once a session actor is read', async () => {
    signIn('member');
    await loadPageModel('/workspace/meetings');
    expect(mocks.responseHeaders.get('cache-control')).toBe(
      'private, no-store'
    );
  });

  it('keeps the mark when the signed-in request ends in a not-found error', async () => {
    signIn('member');
    await expect(loadPageModel('/workspace/meetings/a/b')).rejects.toEqual({
      notFound: true,
    });
    expect(mocks.responseHeaders.get('cache-control')).toBe(
      'private, no-store'
    );
  });

  it('leaves anonymous pages without the mark', async () => {
    signIn(null);
    await loadPageModel(`/r/${code}`);
    expect(mocks.responseHeaders.get('cache-control')).toBeNull();
  });
});

describe('anonymous guest join', () => {
  const guestHostPolicy = {
    ...hostPolicy,
    settings: { shareNotes: false, allowAnonymousGuests: true },
  };

  it('offers guest join without caching when the host allows guests', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    try {
      signIn(null);
      mocks.policy.mockResolvedValue(guestHostPolicy);
      const model = await loadPageModel(`/r/${code}`);
      expect(model).toMatchObject({
        kind: 'guest-join',
        meetingId,
        siteKey: 'site-key',
        returnTo: `/r/${code}`,
        miraBoxTickedByDefault: false,
        miraAcceptanceRevision: 0,
      });
      expect(model).not.toHaveProperty('meetingTitle', 'Weekly sync');
      expect(mocks.responseHeaders.get('cache-control')).toBe(
        'private, no-store'
      );
      expect(reads('workspace_meetings')).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps people without an account out when the host plan cannot host', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    try {
      signIn(null);
      mocks.policy.mockResolvedValue(guestHostPolicy);
      mocks.canHost.mockResolvedValue(false);
      const model = await loadPageModel(`/r/${code}`);
      expect(model).toMatchObject({
        kind: 'account-required',
        returnTo: `/r/${code}`,
        meta: { title: 'Join a meeting | Tuturuuu Meet', indexable: false },
      });
      expect(JSON.stringify(model)).not.toContain('Weekly sync');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
