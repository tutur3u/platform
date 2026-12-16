import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Attendee page contract for event rooms. The real call-access, event-room
 * admission and page-model projection run on mocked storage. The private
 * event-room record decides admission but never reaches the page model sent
 * to the browser.
 */
const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  legacyPlans: vi.fn(),
  currentUser: vi.fn(),
  profileRead: { value: true },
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
  readSatelliteCurrentUser: async (app: string) => ({
    user: await mocks.currentUser(app),
    profileRead: mocks.profileRead.value,
  }),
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

const meetingId = '8ea70000-0000-4000-8000-000000000001';
const code = encodeRoomCode(meetingId);
const wsId = '8ea70000-0000-4000-8000-000000000002';
const hostId = '8ea70000-0000-4000-8000-000000000003';
const coHostId = '8ea70000-0000-4000-8000-000000000004';
const attendeeId = '8ea70000-0000-4000-8000-000000000005';
const otherAttendeeId = '8ea70000-0000-4000-8000-000000000006';
const adminId = '8ea70000-0000-4000-8000-000000000007';
const event: EventRoomRow = {
  id: '8ea70000-0000-4000-8000-000000000008',
  ws_id: wsId,
  slug: 'contract-event',
  short_slug: 'contract-alias',
  meeting_id: meetingId,
  title: 'Contract event',
  host_ids: [hostId],
  co_host_ids: [coHostId],
  allowlist_user_ids: [attendeeId, otherAttendeeId],
  access_mode: 'allowlist',
  waiting_room: true,
  recording: false,
  transcription: false,
  mira: false,
  pinned_qr: false,
  default_activities: ['polls'],
  capacity: 100,
  enabled: true,
  archived_at: null,
  deleted_at: null,
  created_at: '2026-11-30T00:00:00Z',
  updated_at: '2026-11-30T00:00:00Z',
  created_by: adminId,
  updated_by: adminId,
};
const privateKeys = [
  'eventRoom',
  'host_ids',
  'co_host_ids',
  'allowlist_user_ids',
  'short_slug',
  'created_by',
  'updated_by',
];

function table(result: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order', 'limit'])
    query[method] = () => query;
  query.maybeSingle = async () => result;
  query.single = async () => result;
  return query;
}

function signIn(id: string) {
  mocks.sessionUser.mockResolvedValue({
    id,
    email: `${id}@example.com`,
    user_metadata: {},
  });
}

function keysOf(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, keys);
  else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      keysOf(item, keys);
    }
  return keys;
}

function expectNoEventRecord(model: unknown, viewer: string) {
  const keys = keysOf(model);
  for (const key of privateKeys) expect(keys.has(key)).toBe(false);
  const serialized = JSON.stringify(model);
  const hidden = [
    event.id,
    adminId,
    event.short_slug,
    ...[hostId, coHostId, attendeeId, otherAttendeeId].filter(
      (id) => id !== viewer
    ),
  ];
  for (const value of hidden) expect(serialized).not.toContain(value);
}

beforeEach(() => {
  invalidateMeetGuestHostCache(meetingId);
  mocks.responseHeaders.delete('cache-control');
  vi.clearAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  const queries: Record<string, unknown> = {
    workspace_meetings: table({
      data: {
        id: meetingId,
        name: 'Contract event call',
        creator_id: hostId,
        ws_id: wsId,
        time: '2026-11-30T09:00:00Z',
        workspaces: { personal: false },
      },
      error: null,
    }),
    users: table({
      data: { display_name: 'Saved name', avatar_url: null },
      error: null,
    }),
  };
  mocks.from.mockImplementation((name: string) => queries[name]);
  mocks.eventRoom.mockResolvedValue({ data: event, error: null });
  mocks.isParleySession.mockResolvedValue(false);
  mocks.policy.mockResolvedValue({
    canReadNotes: false,
    ended: false,
    lifecycleVersion: 1,
  });
  mocks.membership.mockResolvedValue({ ok: false });
  mocks.canHost.mockResolvedValue(true);
  mocks.hostIdentity.mockResolvedValue({ data: { user: {} }, error: null });
  mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
  mocks.calendarEvent.mockResolvedValue(null);
  mocks.duration.mockResolvedValue(3600);
});
afterEach(() => vi.unstubAllEnvs());

describe('event room attendee page', () => {
  it('refuses an allowlisted attendee when event rooms are disabled globally', async () => {
    signIn(attendeeId);
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');

    await expect(loadPageModel(`/r/${code}`)).rejects.toMatchObject({
      status: 503,
      code: 'feature_disabled',
    });
  });

  it.each([
    ['an allowlisted attendee', attendeeId, 'lobby', false],
    ['a co-host', coHostId, 'open', false],
    ['a host', hostId, 'open', true],
  ] as const)(
    'admits %s without exposing the private event-room record',
    async (_who, viewer, admission, isHost) => {
      signIn(viewer);
      const model = await loadPageModel(`/r/${code}`);
      expect(model).toMatchObject({
        kind: 'room',
        // That it is an event room, never whose.
        isEventRoom: true,
        access: {
          admission,
          isHost,
          canReadWorkspace: false,
          user: { id: viewer },
          meeting: { id: meetingId, ws_id: wsId },
        },
      });
      expect(mocks.eventRoom).toHaveBeenCalledWith('meet_event_rooms_read', {
        p_meeting_id: meetingId,
      });
      expect(mocks.policy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: viewer, eventRoom: event })
      );
      expect(mocks.membership).not.toHaveBeenCalled();
      expectNoEventRecord(model, viewer);
    }
  );
});
