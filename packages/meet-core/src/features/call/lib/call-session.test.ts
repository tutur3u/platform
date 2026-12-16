import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const limits = vi.hoisted(() => vi.fn(async () => ({ maxParticipants: 50 })));
vi.mock('./classroom-policy', () => ({ getMeetRoomCapacityLimits: limits }));
const workspaceSettings = vi.hoisted(() =>
  vi.fn(async () => ({
    roomDefaults: {},
    roomMiraEnabled: true,
    revision: 0,
    updatedAt: null,
  }))
);
vi.mock('../../workspace-settings/server', () => ({
  readWorkspaceMeetSettings: workspaceSettings,
}));
import { getMeetCallSession, meetDeviceIdentity } from './call-session';

it('binds a stable device identity to both account and device', async () => {
  const identity = await meetDeviceIdentity('account-a', 'device-a');
  expect(await meetDeviceIdentity('account-a', 'device-a')).toBe(identity);
  expect(await meetDeviceIdentity('account-b', 'device-a')).not.toBe(identity);
  expect(await meetDeviceIdentity('account-a', 'device-b')).not.toBe(identity);
  expect(identity).toMatch(
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
  );
});

it('reads capacity for admission and settings writes, skipping internal service and state reads', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const person = {
    displayName: 'Minh',
    isHost: true,
    meetingId: id,
    userId: id,
    wsId: id,
  };
  await getMeetCallSession({ ...person, service: true });
  await getMeetCallSession({ ...person, readRoomState: true });
  expect(limits).not.toHaveBeenCalled();
  await getMeetCallSession(person);
  await getMeetCallSession({ ...person, readRoomState: false });
  expect(limits).toHaveBeenCalledTimes(2);
});

it('gives a member without a device id a stable connection id that is not the account id', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const account = '22222222-2222-4222-8222-222222222222';
  const id = '33333333-3333-4333-8333-333333333333';
  const person = {
    displayName: 'Minh',
    isHost: false,
    meetingId: id,
    userId: account,
    wsId: id,
  };
  const read = async (
    input: Partial<Parameters<typeof getMeetCallSession>[0]>
  ) =>
    verifyMeetRealtimeToken(
      (await getMeetCallSession({ ...person, ...input })).token,
      'call-session-secret'
    );
  const socket = await read({});
  expect(socket?.accountId).toBe(account);
  expect(socket?.userId).not.toBe(account);
  // Reconnects and service calls share one identity in the room.
  expect((await read({}))?.userId).toBe(socket?.userId);
  expect((await read({ service: true }))?.userId).toBe(socket?.userId);
  // A device id still gives each device its own id.
  const device = await read({
    deviceId: '44444444-4444-4444-8444-444444444444',
  });
  expect(device?.userId).toBe(
    await meetDeviceIdentity(account, '44444444-4444-4444-8444-444444444444')
  );
  // A guest id is already a per-meeting pseudonym and stays as issued.
  const guest = await read({ guest: true });
  expect(guest?.userId).toBe(account);
  expect(guest?.limits.stream?.tier).toBe('free');
  const staffRoomGuest = await read({
    guest: true,
    maxRoomDurationSeconds: 604800,
  });
  expect(staffRoomGuest?.admission).toBe('lobby');
  expect(staffRoomGuest?.limits.stream?.tier).toBe('paid');
  expect(staffRoomGuest?.limits.maxRoomDurationSeconds).toBe(604800);
});

it('skips the workspace defaults read for read-only room-state tokens', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  workspaceSettings.mockClear();
  await getMeetCallSession({
    displayName: 'Minh',
    isHost: true,
    meetingId: id,
    readRoomState: true,
    userId: id,
    wsId: id,
  });
  expect(workspaceSettings).not.toHaveBeenCalled();
});

it('signs the workspace Meet defaults into join and writable service tokens', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const id = '55555555-5555-4555-8555-555555555555';
  const person = {
    displayName: 'Minh',
    isHost: true,
    meetingId: id,
    userId: id,
    wsId: id,
  };
  const read = async (service = false) =>
    verifyMeetRealtimeToken(
      (await getMeetCallSession({ ...person, service })).token,
      'call-session-secret'
    );
  expect((await read())?.roomDefaults).toBeUndefined();
  workspaceSettings.mockResolvedValue({
    roomDefaults: { skipLobby: true, micsLocked: true },
    roomMiraEnabled: true,
    revision: 4,
    updatedAt: '2026-11-29T03:00:00.000Z',
  } as never);
  const expected = {
    revision: '4',
    settings: { skipLobby: true, micsLocked: true },
  };
  expect((await read())?.roomDefaults).toEqual(expected);
  expect((await read(true))?.roomDefaults).toEqual(expected);
  // A failed read never blocks joining; the room keeps what it holds.
  workspaceSettings.mockRejectedValue(new Error('down'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await read())?.roomDefaults).toBeUndefined();
  expect(warn).toHaveBeenCalledWith('Meet workspace defaults unavailable', {
    name: 'Error',
  });
  // A settings read must not show platform values as the workspace's own.
  await expect(
    getMeetCallSession({ ...person, requireRoomDefaults: true })
  ).rejects.toThrow('down');
  warn.mockRestore();
});

it('keys every guest token to the server-issued guest session, whatever the client sends', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const guestSession = '55555555-5555-4555-8555-555555555555';
  const other = '66666666-6666-4666-8666-666666666666';
  const id = '77777777-7777-4777-8777-777777777777';
  const read = async (input: Record<string, unknown>) =>
    verifyMeetRealtimeToken(
      (
        await getMeetCallSession({
          displayName: 'QA Guest',
          isHost: false,
          guest: true,
          meetingId: id,
          userId: guestSession,
          wsId: id,
          ...input,
        } as Parameters<typeof getMeetCallSession>[0])
      ).token,
      'call-session-secret'
    );
  const tokens = await Promise.all([
    // First join, a rejoin and a second device each pick their own device id.
    read({}),
    read({ deviceId: '88888888-8888-4888-8888-888888888888' }),
    read({ deviceId: '99999999-9999-4999-8999-999999999999' }),
    // A stray account id never replaces the session the server resolved.
    read({ accountId: other }),
  ]);
  for (const token of tokens) {
    expect(token?.guest).toBe(true);
    expect(token?.accountId).toBe(guestSession);
  }
  expect(new Set(tokens.map((token) => token?.userId)).size).toBe(3);
});

it('signs the member claim only on a full member’s own participant token', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const id = '55555555-5555-4555-8555-555555555555';
  const person = {
    displayName: 'Minh',
    isHost: false,
    meetingId: id,
    userId: id,
    wsId: id,
    fullMember: true,
  };
  const read = async (
    input: Partial<Parameters<typeof getMeetCallSession>[0]>
  ) =>
    verifyMeetRealtimeToken(
      (await getMeetCallSession({ ...person, ...input })).token,
      'call-session-secret'
    );
  const member = await read({});
  expect(member?.workspaceMember).toBe(true);
  // The claim adds no service scope.
  expect(member?.scopes).not.toContain('meet:workspace-member');
  expect(member?.scopes).not.toContain('meet:server');
  expect((await read({ fullMember: false }))?.workspaceMember).toBeUndefined();
  expect((await read({ service: true }))?.workspaceMember).toBeUndefined();
  expect((await read({ guest: true }))?.workspaceMember).toBeUndefined();
  expect(
    (
      await read({
        eventRoom: {
          host_ids: [],
          co_host_ids: [],
          capacity: 50,
          waiting_room: false,
          access_mode: 'signed_in',
          recording: false,
          transcription: false,
          mira: true,
          pinned_qr: false,
          default_activities: [],
        } as never,
      })
    )?.workspaceMember
  ).toBeUndefined();
});

it('signs trusted join only on an outside participant’s own lobby token', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const id = '66666666-6666-4666-8666-666666666666';
  const read = async (
    input: Partial<Parameters<typeof getMeetCallSession>[0]>
  ) =>
    verifyMeetRealtimeToken(
      (
        await getMeetCallSession({
          displayName: 'Lan',
          isHost: false,
          meetingId: id,
          userId: id,
          wsId: id,
          admission: 'lobby',
          trustedJoin: true,
          ...input,
        })
      ).token,
      'call-session-secret'
    );
  const trusted = await read({});
  expect(trusted).toMatchObject({ admission: 'lobby', trustedJoin: true });
  expect(trusted?.workspaceMember).toBeUndefined();
  expect((await read({ admission: 'open' }))?.trustedJoin).toBeUndefined();
  expect((await read({ service: true }))?.trustedJoin).toBeUndefined();
  expect((await read({ guest: true }))?.trustedJoin).toBeUndefined();
});

it('INV-10: dedicated scenario tokens set meetingApp=parley, omit eventHost, and strip privacy/proactive roomDefaults', async () => {
  process.env.MEET_REALTIME_TOKEN_SECRET = 'call-session-secret';
  const { verifyMeetRealtimeToken } =
    await import('@tuturuuu/realtime/meet/token');
  const id = '99999999-9999-4999-8999-999999999999';
  workspaceSettings.mockResolvedValueOnce({
    roomDefaults: {
      allowAnonymousGuests: true,
      publicLinkPreview: true,
      shareNotes: true,
      shareNotesAfterMeeting: true,
      miraProactive: true,
      miraProactiveConfidence: 'balanced',
      miraProactiveLength: 'brief',
      miraProactiveLanguage: 'en',
      miraSuggestions: true,
      micsLocked: true,
    },
    roomMiraEnabled: true,
    revision: 7,
    updatedAt: '2026-12-06T00:00:00.000Z',
  } as never);
  const session = await getMeetCallSession({
    displayName: 'Facilitator',
    isHost: true,
    canHostEvent: true,
    scenarioRoom: true,
    meetingId: id,
    userId: id,
    wsId: id,
    maxRoomDurationSeconds: 7200,
  });
  const payload = verifyMeetRealtimeToken(session.token, 'call-session-secret');
  expect(payload?.meetingApp).toBe('parley');
  expect(payload?.limits.maxRoomDurationSeconds).toBe(7200);
  expect(payload?.eventHost).toBeUndefined();
  expect(payload?.roomDefaults).toEqual({
    revision: '7',
    settings: { micsLocked: true },
  });
});

it('leaves no rejection unhandled when both the defaults and the capacity fail', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  workspaceSettings.mockRejectedValueOnce(new Error('defaults'));
  limits.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) =>
        setTimeout(() => reject(new Error('capacity')), 20)
      )
  );
  try {
    await expect(
      getMeetCallSession({
        displayName: 'Minh',
        isHost: true,
        meetingId: id,
        requireRoomDefaults: true,
        userId: id,
        wsId: id,
      })
    ).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off('unhandledRejection', unhandled);
  }
});
