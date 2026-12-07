import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: 'meet' as 'meet' | 'parley',
  scenario: vi.fn(),
  scenarioMode: vi.fn(),
  parleyAccess: vi.fn(),
  tier: vi.fn(),
  user: vi.fn(),
  admin: vi.fn(),
  membership: vi.fn(),
  host: vi.fn(),
  meeting: vi.fn(),
  eventRoom: vi.fn(),
  eventRoomRpc: vi.fn(),
  eventRoomMarker: vi.fn(),
  profile: vi.fn(),
  join: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: mocks.scenario,
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: mocks.scenarioMode,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: mocks.parleyAccess,
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({
  get MEETING_APP() {
    return mocks.app;
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: mocks.eventRoom,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  getHostMeetingTier: mocks.tier,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { isOutsideMeetViewer } from '../server/outside-viewer';
import { getMeetCallAccess } from './call-access';

const meetingId = '00000000-0000-4000-8000-000000000001';
beforeEach(() => {
  mocks.app = 'meet';
  vi.resetAllMocks();
  mocks.scenario.mockResolvedValue(false);
  mocks.scenarioMode.mockImplementation(async (id: string) =>
    (await mocks.scenario(id)) ? 'dedicated' : null
  );
  mocks.eventRoom.mockResolvedValue(null);
  mocks.tier.mockResolvedValue('FREE');
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: mocks.meeting };
  query.select.mockImplementation((columns: string) =>
    columns === 'is_event_room'
      ? {
          eq: () => ({
            abortSignal: () => ({ maybeSingle: mocks.eventRoomMarker }),
          }),
        }
      : query
  );
  query.eq.mockReturnValue(query);
  mocks.join.mockResolvedValue({ data: true, error: null });
  mocks.admin.mockResolvedValue({
    rpc: mocks.join,
    schema: () => ({
      rpc: () => ({ abortSignal: mocks.eventRoomRpc }),
    }),
    from: (table: string) => {
      if (table !== 'users') return query;
      const profileQuery = {
        select: vi.fn(),
        eq: vi.fn(),
        maybeSingle: mocks.profile,
      };
      profileQuery.select.mockReturnValue(profileQuery);
      profileQuery.eq.mockReturnValue(profileQuery);
      return profileQuery;
    },
    auth: { admin: { getUserById: mocks.host } },
  });
  mocks.profile.mockResolvedValue({ data: null, error: null });
  mocks.user.mockResolvedValue({ id: 'external', email: 'guest@example.com' });
  mocks.membership.mockResolvedValue({ ok: false });
  mocks.meeting.mockResolvedValue({
    data: {
      id: meetingId,
      ws_id: 'workspace',
      creator_id: 'host',
      name: 'Invited call',
    },
    error: null,
  });
  mocks.host.mockImplementation(async (id: string) => ({
    data: {
      user:
        id === 'host'
          ? staffUser('host@tuturuuu.com')
          : {
              email: 'guest@example.com',
              email_confirmed_at: '2026-01-01',
              identities: [{ provider: 'email', identity_data: {} }],
            },
    },
    error: null,
  }));
});

function staffUser(email: string, confirmed: string | null = '2026-01-01') {
  return {
    email,
    email_confirmed_at: confirmed,
    identities: [{ provider: 'email', identity_data: {} }],
  };
}

it('lets a verified Tuturuuu joiner skip a Tuturuuu host’s lobby as an outsider', async () => {
  mocks.host.mockImplementation(async (id: string) => ({
    data: {
      user: staffUser(
        id === 'host' ? 'host@tuturuuu.com' : 'peer@tuturuuu.com'
      ),
    },
    error: null,
  }));
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({
    admission: 'lobby',
    trustedJoin: true,
    canReadWorkspace: false,
    isHost: false,
  });
  expect(isOutsideMeetViewer(access)).toBe(true);
  expect(mocks.host).toHaveBeenCalledWith('external');
});

it('keeps a verified Tuturuuu joiner in a non-Tuturuuu host’s lobby', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
  mocks.tier.mockResolvedValue('PLUS');
  mocks.host.mockImplementation(async (id: string) => ({
    data: {
      user:
        id === 'host'
          ? staffUser('host@example.com')
          : staffUser('peer@tuturuuu.com'),
    },
    error: null,
  }));
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({ admission: 'lobby' });
  expect(access).not.toHaveProperty('trustedJoin');
});

it('keeps the lobby when the joiner lookup errors with a staff user', async () => {
  mocks.host.mockImplementation(async (id: string) =>
    id === 'host'
      ? { data: { user: staffUser('host@tuturuuu.com') }, error: null }
      : {
          data: { user: staffUser('peer@tuturuuu.com') },
          error: new Error('partial'),
        }
  );
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({ admission: 'lobby' });
  expect(access).not.toHaveProperty('trustedJoin');
});

it.each([
  ['an unconfirmed address', staffUser('peer@tuturuuu.com', null)],
  ['a lookalike domain', staffUser('peer@tuturuuu.com.evil.test')],
  [
    'a QA account',
    { ...staffUser('peer@tuturuuu.com'), app_metadata: { qa_test: true } },
  ],
])('keeps %s in the lobby of a Tuturuuu host', async (_label, joiner) => {
  mocks.user.mockResolvedValue({
    id: 'external',
    email: 'peer@tuturuuu.com',
    user_metadata: { display_name: 'Tuturuuu Staff' },
  });
  mocks.host.mockImplementation(async (id: string) => ({
    data: { user: id === 'host' ? staffUser('host@tuturuuu.com') : joiner },
    error: null,
  }));
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({ admission: 'lobby' });
  expect(access).not.toHaveProperty('trustedJoin');
});

it('keeps the lobby when the joiner identity lookup fails', async () => {
  mocks.host.mockImplementation(async (id: string) =>
    id === 'host'
      ? { data: { user: staffUser('host@tuturuuu.com') }, error: null }
      : { data: { user: null }, error: new Error('unavailable') }
  );
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({ admission: 'lobby' });
  expect(access).not.toHaveProperty('trustedJoin');
});

it('admits an ordinary call when the event schema has not been applied', async () => {
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { readMeetEventRoomForCall } = await vi.importActual<
    typeof import('@tuturuuu/utils/meet-event-rooms-server')
  >('@tuturuuu/utils/meet-event-rooms-server');
  mocks.eventRoom.mockImplementationOnce(readMeetEventRoomForCall);
  mocks.eventRoomRpc.mockResolvedValue({ error: { code: 'PGRST202' } });
  mocks.eventRoomMarker.mockResolvedValue({ error: { code: '42703' } });
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });

  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access.admission).toBe('open');
  expect(access).not.toHaveProperty('eventRoom');
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'Meet event room schema unavailable',
    { code: '42703' }
  );
});

it('uses event admission for an external attendee in a non-root workspace', async () => {
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  mocks.eventRoom.mockResolvedValue({
    meeting_id: meetingId,
    ws_id: 'workspace',
    enabled: true,
    archived_at: null,
    host_ids: ['host'],
    co_host_ids: [],
    access_mode: 'signed_in',
    allowlist_user_ids: [],
    waiting_room: true,
  });
  await expect(getMeetCallAccess(meetingId, 'Guest')).resolves.toMatchObject({
    meeting: { ws_id: 'workspace' },
    eventRoom: { meeting_id: meetingId },
    admission: 'lobby',
    canReadWorkspace: false,
  });
  expect(mocks.membership).not.toHaveBeenCalled();
  expect(mocks.tier).not.toHaveBeenCalled();
});

it('denies an expired QA class before checking workspace access', async () => {
  mocks.join.mockResolvedValue({ data: false, error: null });
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
  expect(mocks.join).toHaveBeenCalledWith('can_join_upskii_qa_live_class', {
    p_meeting_id: meetingId,
  });
  expect(mocks.membership).not.toHaveBeenCalled();
});

it('fails closed when the QA entitlement lookup fails', async () => {
  mocks.join.mockRejectedValueOnce(new Error('unavailable'));
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 503,
  });
  expect(mocks.membership).not.toHaveBeenCalled();
});

it('allows an external signed-in invitee without granting workspace access', async () => {
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    isHost: false,
    canReadWorkspace: false,
    user: { id: 'external' },
  });
  expect(mocks.host).toHaveBeenCalledWith('host');
});

it.each([
  {
    email: 'host@example.com',
    email_confirmed_at: '2026-01-01',
    identities: [{ provider: 'email', identity_data: {} }],
  },
  {
    email: 'host@tuturuuu.com.attacker.test',
    email_confirmed_at: '2026-01-01',
    identities: [{ provider: 'email', identity_data: {} }],
  },
  { email: 'host@tuturuuu.com', email_confirmed_at: null },
])(
  'rejects guests when the creator is not a verified company account: %j',
  async (user) => {
    mocks.host.mockResolvedValue({ data: { user }, error: null });
    await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
      status: 403,
    });
  }
);

it('keeps workspace members admitted without making them hosts', async () => {
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    isHost: false,
    canReadWorkspace: true,
  });
  expect(mocks.host).not.toHaveBeenCalled();
});

it('does not let a removed creator regain host access as a guest', async () => {
  mocks.user.mockResolvedValue({ id: 'host' });
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
});

it('requires sign-in before reading meeting metadata', async () => {
  mocks.user.mockResolvedValue(null);
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 401,
  });
  expect(mocks.admin).not.toHaveBeenCalled();
});

it('does not turn a failed membership lookup into guest access', async () => {
  mocks.membership.mockResolvedValue({
    ok: false,
    error: 'membership_lookup_failed',
  });
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 500,
  });
  expect(mocks.host).not.toHaveBeenCalled();
});

it('preserves workspace guest admission without exposing member-only archives', async () => {
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'GUEST' });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    admission: 'open',
    canReadWorkspace: false,
  });
  expect(mocks.membership).toHaveBeenCalledWith(
    expect.objectContaining({ requiredType: 'ANY' })
  );
  expect(mocks.host).not.toHaveBeenCalled();
});

it('keeps a personal meeting invite scoped to the external guest lobby', async () => {
  mocks.meeting.mockResolvedValue({
    data: {
      id: meetingId,
      ws_id: 'workspace',
      creator_id: 'host',
      workspaces: { personal: true },
    },
    error: null,
  });

  await expect(getMeetCallAccess(meetingId, 'Guest')).resolves.toMatchObject({
    admission: 'lobby',
    canReadWorkspace: false,
    isHost: false,
    user: { id: 'external' },
  });
});

it('uses the profile name and canonical personal workspace path', async () => {
  mocks.user.mockResolvedValue({
    id: 'host',
    user_metadata: { display_name: 'Meeting Host' },
    email: 'host@tuturuuu.com',
  });
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  mocks.meeting.mockResolvedValue({
    data: {
      id: meetingId,
      ws_id: meetingId,
      creator_id: 'host',
      workspaces: { personal: true },
    },
    error: null,
  });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    displayName: 'Meeting Host',
    workspaceSlug: 'personal',
    admission: 'open',
    isHost: true,
  });
});

it('does not grant host privileges to a creator downgraded to workspace guest', async () => {
  mocks.user.mockResolvedValue({ id: 'host' });
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'GUEST' });
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
});

it('uses the stored profile for app sessions without profile metadata', async () => {
  mocks.profile.mockResolvedValue({
    data: {
      display_name: null,
      user_private_details: { full_name: 'Stored Full Name' },
    },
    error: null,
  });
  expect(await getMeetCallAccess(meetingId, 'Khách')).toMatchObject({
    displayName: 'Stored Full Name',
  });
});
it('uses the localized fallback for an unnamed guest', async () => {
  mocks.user.mockResolvedValue({ id: 'external', user_metadata: {} });
  expect(await getMeetCallAccess(meetingId, 'Khách')).toMatchObject({
    displayName: 'Khách',
  });
});

it('requests a saved display name when only an email fallback exists', async () => {
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    displayName: 'guest@example.com',
    needsDisplayName: true,
  });
});

it('reuses a saved profile display name on the next join', async () => {
  mocks.profile.mockResolvedValue({
    data: { display_name: 'Saved guest' },
    error: null,
  });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    displayName: 'Saved guest',
    needsDisplayName: false,
  });
});

it('does not ask to overwrite a profile whose lookup temporarily failed', async () => {
  mocks.profile.mockResolvedValue({
    data: null,
    error: { code: 'unavailable' },
  });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    needsDisplayName: false,
  });
});

it('suggests an account name but saves a preferred display name before future joins', async () => {
  mocks.user.mockResolvedValue({
    id: 'external',
    email: 'guest@example.com',
    user_metadata: { full_name: 'Account name' },
  });
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    needsDisplayName: true,
    suggestedDisplayName: 'Account name',
  });
});

const verifiedPaidHost = {
  data: {
    user: {
      email: 'paid@example.test',
      email_confirmed_at: '2026-01-01',
      identities: [{ provider: 'email', identity_data: {} }],
    },
  },
  error: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('keeps paid external hosting closed while the paid-tier flag is unset', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', '');
  mocks.host.mockResolvedValue(verifiedPaidHost);
  mocks.tier.mockResolvedValue('PLUS');
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
  expect(mocks.tier).not.toHaveBeenCalled();
});

it.each(['PLUS', 'PRO', 'ENTERPRISE'])(
  'admits invitees of a verified external %s host without workspace access',
  async (tier) => {
    vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
    mocks.host.mockResolvedValue({
      data: {
        user: {
          email: 'paid@example.test',
          email_confirmed_at: '2026-01-01',
          identities: [{ provider: 'email', identity_data: {} }],
        },
      },
      error: null,
    });
    mocks.tier.mockResolvedValue(tier);
    expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
      isHost: false,
      canReadWorkspace: false,
    });
    expect(mocks.tier).toHaveBeenCalledWith('host');
  }
);
it('rejects an unverified paid host', async () => {
  mocks.host.mockResolvedValue({
    data: { user: { email: 'paid@example.test', email_confirmed_at: null } },
    error: null,
  });
  mocks.tier.mockResolvedValue('PLUS');
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
  expect(mocks.tier).not.toHaveBeenCalled();
});

it('fails closed with retryable status when host entitlement is unavailable', async () => {
  vi.stubEnv('MEET_PAID_TIER_HOSTING_ENABLED', 'true');
  mocks.host.mockResolvedValue({
    data: {
      user: {
        email: 'paid@example.test',
        email_confirmed_at: '2026-01-01',
        identities: [{ provider: 'email', identity_data: {} }],
      },
    },
    error: null,
  });
  mocks.tier.mockRejectedValueOnce(new Error('Unavailable'));
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 503,
  });
});

it('denies non-whitelisted access to a Parley room through Meet', async () => {
  mocks.scenario.mockResolvedValue(true);
  mocks.parleyAccess.mockResolvedValue(false);
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 403,
  });
});
it('admits an approved Parley participant with an approved facilitator', async () => {
  mocks.app = 'parley';
  mocks.scenario.mockResolvedValue(true);
  mocks.parleyAccess.mockResolvedValue(true);
  expect(await getMeetCallAccess(meetingId, 'Guest')).toMatchObject({
    isHost: false,
  });
  expect(mocks.tier).not.toHaveBeenCalled();
});

it('INV-05: admits approved host and attendee to a dedicated scenario room in Meet with trustedJoin disabled', async () => {
  mocks.scenarioMode.mockResolvedValue('dedicated');
  mocks.parleyAccess.mockResolvedValue(true);
  const attendeeAccess = await getMeetCallAccess(meetingId, 'Guest');
  expect(attendeeAccess).toMatchObject({
    isHost: false,
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    admission: 'lobby',
  });
  expect(attendeeAccess).not.toHaveProperty('trustedJoin');
  expect(mocks.tier).not.toHaveBeenCalled();

  mocks.user.mockResolvedValue({ id: 'host', email: 'host@example.com' });
  mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  const hostAccess = await getMeetCallAccess(meetingId, 'Host');
  expect(hostAccess).toMatchObject({
    isHost: true,
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    admission: 'open',
  });
  expect(hostAccess).not.toHaveProperty('trustedJoin');
});

it('INV-05: fails closed with 503 when scenario mode or hasParleyAccess errors', async () => {
  mocks.scenarioMode.mockRejectedValueOnce(new Error('db down'));
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 503,
  });

  mocks.scenarioMode.mockResolvedValueOnce('dedicated');
  mocks.parleyAccess.mockRejectedValueOnce(new Error('auth down'));
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 503,
  });
});

it('INV-06: preserves ordinary Meet admission for activity-mode scenario rooms and excludes event rooms', async () => {
  mocks.scenarioMode.mockResolvedValue('activity');
  mocks.parleyAccess.mockResolvedValue(false);
  const access = await getMeetCallAccess(meetingId, 'Guest');
  expect(access).toMatchObject({
    isHost: false,
    scenarioRoom: false,
    scenarioSessionMode: 'activity',
    admission: 'lobby',
  });
  expect(mocks.parleyAccess).not.toHaveBeenCalled();

  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  mocks.scenarioMode.mockResolvedValueOnce('dedicated');
  mocks.eventRoom.mockResolvedValueOnce({
    meeting_id: meetingId,
    ws_id: 'workspace',
    enabled: true,
    archived_at: null,
    host_ids: ['host'],
    co_host_ids: [],
    access_mode: 'signed_in',
    allowlist_user_ids: [],
    waiting_room: true,
  });
  await expect(getMeetCallAccess(meetingId, 'Guest')).resolves.toMatchObject({
    eventRoom: { meeting_id: meetingId },
    scenarioRoom: false,
    scenarioSessionMode: null,
  });
});

it('uses an injected meeting row and Parley flag with the same decisions', async () => {
  const meeting = vi.fn().mockResolvedValue({
    data: {
      id: meetingId,
      ws_id: 'workspace',
      creator_id: 'host',
      name: 'Invited call',
      workspaces: { personal: false },
    },
    error: null,
  });
  const isParleySession = vi.fn().mockResolvedValue(false);
  expect(
    await getMeetCallAccess(meetingId, 'Guest', { meeting, isParleySession })
  ).toMatchObject({ isHost: false, admission: 'lobby' });
  expect(meeting).toHaveBeenCalledTimes(1);
  expect(isParleySession).toHaveBeenCalledWith(false);
  expect(mocks.meeting).not.toHaveBeenCalled();
  expect(mocks.scenarioMode).not.toHaveBeenCalled();
});

it('rejects an injected dedicated scenario session for a user without Parley access', async () => {
  mocks.parleyAccess.mockResolvedValue(false);
  await expect(
    getMeetCallAccess(meetingId, 'Guest', {
      isParleySession: async () => true,
    })
  ).rejects.toMatchObject({ status: 403 });
});

it('still checks sign-in before reading injected sources', async () => {
  mocks.user.mockResolvedValue(null);
  const meeting = vi.fn();
  await expect(
    getMeetCallAccess(meetingId, 'Guest', { meeting })
  ).rejects.toMatchObject({ status: 401 });
  expect(meeting).not.toHaveBeenCalled();
});
