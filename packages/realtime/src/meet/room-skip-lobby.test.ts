import { describe, expect, it } from 'vitest';
import type { MeetRealtimeClientMessage } from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
} from './room';

const now = '2026-09-07T14:00:00.000Z';
const id = (n: number) =>
  `9b5c036d-d38d-4c12-b8e8-${String(n).padStart(12, '0')}`;
const token = (n: number, overrides: Record<string, unknown> = {}) => {
  const role = n === 1 ? 'host' : 'speaker';
  return meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: id(n),
    accountId: id(n),
    displayName: `person ${n}`,
    roomId: 'test',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: {},
    scopes: getMeetRealtimeScopesForRole(role),
    ...overrides,
  });
};
const host = token(1);
const member = token(2);
const guest = token(3, { guest: true });
const other = token(4);
const run = (
  state: ReturnType<typeof createMeetRoomSnapshot>,
  message: MeetRealtimeClientMessage,
  as = host
) =>
  applyMeetRoomCommand(state, {
    message,
    token: as,
    now,
    notesEligible: true,
  });
const hosted = () => admitOrHold(createMeetRoomSnapshot(), host, now).state;
const skip = (on: boolean, requestId?: string) =>
  ({
    type: 'room.settings.update',
    settings: { skipLobby: on },
    ...(requestId ? { requestId } : {}),
  }) satisfies MeetRealtimeClientMessage;

it('preserves verified and manual guest admission when event mode is off', () => {
  const room = run(hosted(), {
    type: 'room.settings.update',
    settings: { allowAnonymousGuests: true, skipLobby: true },
  }).state;
  expect(room.settings?.eventModeExpiresAt).toBeUndefined();

  const verified = token(5, { guest: true, guestTurnstileVerified: true });
  const afterVerified = admitOrHold(room, verified, now).state;
  expect(afterVerified.presence[verified.userId]).toBeDefined();

  const afterUnverified = admitOrHold(afterVerified, guest, now).state;
  expect(afterUnverified.presence[guest.userId]).toBeUndefined();
  expect(afterUnverified.waiting[guest.userId]).toBeDefined();

  // Admit all leaves an unverified guest for an individual decision.
  const afterBulk = run(afterUnverified, {
    type: 'admission.decideAll',
    admit: true,
  }).state;
  expect(afterBulk.presence[guest.userId]).toBeUndefined();
  expect(afterBulk.waiting[guest.userId]).toBeDefined();

  const afterApproval = run(afterBulk, {
    type: 'admission.decide',
    userId: guest.userId,
    admit: true,
  }).state;
  expect(afterApproval.presence[guest.userId]).toBeDefined();
  expect(afterApproval.waiting[guest.userId]).toBeUndefined();
  expect(afterApproval.eventAdmissionAudit).toBeUndefined();
});

describe('automatic admission of signed-in people', () => {
  it('admits a signed-in person who arrives after the host turned it on', () => {
    const on = run(hosted(), skip(true)).state;
    const joined = admitOrHold(on, member, now);
    expect(joined.state.presence[member.userId]).toBeDefined();
    expect(joined.state.waiting[member.userId]).toBeUndefined();
  });

  it('admits the signed-in people already waiting when it turns on, not guests', () => {
    let state = hosted();
    for (const person of [member, guest, other])
      state = admitOrHold(state, person, now).state;
    expect(Object.keys(state.waiting)).toHaveLength(3);
    const result = run(state, skip(true));
    expect(Object.keys(result.state.presence).sort()).toEqual(
      [host.userId, member.userId, other.userId].sort()
    );
    expect(Object.keys(result.state.waiting)).toEqual([guest.userId]);
    expect(
      result.direct
        .filter((entry) => entry.message.type === 'admission.result')
        .map((entry) => entry.userId)
        .sort()
    ).toEqual([member.userId, other.userId].sort());
    expect(result.toManagers.map((message) => message.type)).toContain(
      'admission.pending'
    );
    expect(result.broadcast.map((message) => message.type)).toContain(
      'presence'
    );
    expect(result.broadcast.map((message) => message.type)).toContain(
      'room.settings'
    );
  });

  it('keeps a denied account waiting and leaves everyone alone when it turns off', () => {
    let state = hosted();
    state = admitOrHold(state, member, now).state;
    state = admitOrHold(state, other, now).state;
    state = run(state, {
      type: 'admission.decide',
      userId: member.userId,
      admit: false,
    }).state;
    state = admitOrHold(state, member, now).state;
    const turnedOn = run(state, skip(true));
    expect(turnedOn.state.presence[other.userId]).toBeDefined();
    expect(turnedOn.state.waiting[member.userId]).toBeDefined();
    const off = run(turnedOn.state, skip(false));
    expect(off.state.presence[other.userId]).toBeDefined();
    expect(off.direct).toEqual([]);
  });

  it('does not admit anyone while admission is closed', () => {
    const state = admitOrHold(hosted(), member, now).state;
    const result = run(state, {
      type: 'room.settings.update',
      settings: { skipLobby: true, admissionClosed: true },
    });
    expect(result.state.waiting[member.userId]).toBeDefined();
  });

  it('answers the sender with the settings the room holds', () => {
    const result = run(hosted(), skip(true, 'req-1'));
    expect(result.reply).toEqual([
      {
        type: 'room.settings',
        settings: expect.objectContaining({ skipLobby: true }),
        features: [
          'joinQr',
          'joinQrPin',
          'assistantLanguage',
          'reactionEmoji',
          'miraProactiveOptions',
          'chatHistory',
        ],
        serverNow: expect.any(String),
        requestId: 'req-1',
      },
    ]);
    expect(run(hosted(), skip(true)).reply).toEqual([]);
  });

  it('refuses a non-host and names the request in the refusal', () => {
    const state = admitOrHold(hosted(), member, now).state;
    const admitted = run(state, {
      type: 'admission.decide',
      userId: member.userId,
      admit: true,
    }).state;
    const refused = run(admitted, skip(true, 'req-2'), member);
    expect(refused.state.settings?.skipLobby).toBeUndefined();
    expect(refused.reply).toEqual([
      { type: 'error', error: 'permission_denied', requestId: 'req-2' },
    ]);
  });
});

describe('event room admission', () => {
  const staff = token(1, {
    eventHost: true,
    limits: { maxRoomDurationSeconds: 8 * 60 * 60 },
  });
  const enable = {
    type: 'room.settings.update',
    settings: { eventMode: true },
  } satisfies MeetRealtimeClientMessage;
  const eventRoom = () =>
    run(admitOrHold(createMeetRoomSnapshot(), staff, now).state, enable, staff)
      .state;

  it('requires explicit staff-host enablement and records the six-hour expiry', () => {
    expect(
      run(hosted(), enable).state.settings?.eventModeExpiresAt
    ).toBeUndefined();
    const state = eventRoom();
    const expiresAt = Date.parse(now) + 6 * 60 * 60_000;
    expect(state.settings?.eventModeExpiresAt).toBe(expiresAt);
    expect(state.eventActivationAudit).toEqual([
      {
        action: 'event_enabled',
        roomId: staff.roomId,
        meetingId: staff.meetingId,
        wsId: staff.wsId,
        actorId: staff.userId,
        at: now,
        expiresAt,
      },
    ]);
    expect(run(state, enable, staff).state.eventActivationAudit).toHaveLength(
      1
    );
    expect(
      admitOrHold(state, guest, new Date(expiresAt).toISOString()).state
        .waiting[guest.userId]
    ).toBeDefined();
  });

  it('ends event admission when the default two-hour room ends', () => {
    const state = run(hosted(), enable, staff).state;
    const roomEndsAt = Date.parse(now) + 2 * 60 * 60_000;
    expect(state.budget?.expiresAt).toBe(roomEndsAt);
    expect(state.settings?.eventModeExpiresAt).toBe(
      Date.parse(now) + 6 * 60 * 60_000
    );
    const eventGuest = {
      ...guest,
      guestEventProof: state.settings?.eventModeExpiresAt,
    };
    const waiting = admitOrHold(state, eventGuest, now).state;
    expect(waiting.waiting[guest.userId]).toBeDefined();

    const roomEnd = new Date(roomEndsAt).toISOString();
    const closed = admitOrHold(waiting, eventGuest, roomEnd);
    expect(closed.state.endedAt).toBe(roomEnd);
    expect(closed.state.waiting).toEqual({});
    expect(closed.disconnect).toContain(guest.userId);
    expect(admitOrHold(closed.state, eventGuest, roomEnd).reply).toContainEqual(
      {
        type: 'room.ended',
      }
    );
  });

  it('requires current proof for manual admission and preserves verified skip-lobby', () => {
    const event = eventRoom();
    const state = run(
      event,
      {
        type: 'room.settings.update',
        settings: { skipLobby: true, allowAnonymousGuests: true },
      },
      staff
    ).state;
    // A guest without any proof waits for an individual host decision.
    const held = admitOrHold(state, guest, now);
    expect(held.disconnect).not.toContain(guest.userId);
    expect(held.state.waiting[guest.userId]).toMatchObject({
      unverified: true,
    });
    const stale = { ...guest, guestEventProof: 1_000 };
    expect(admitOrHold(state, stale, now).disconnect).toContain(guest.userId);
    const manual = {
      ...guest,
      guestEventProof: state.settings?.eventModeExpiresAt,
    };
    const waiting = admitOrHold(state, manual, now).state;
    expect(waiting.presence[guest.userId]).toBeUndefined();
    expect(waiting.waiting[guest.userId]).toBeDefined();
    const optedIn = token(5, { guest: true, guestTurnstileVerified: true });
    expect(
      admitOrHold(waiting, optedIn, now).state.presence[optedIn.userId]
    ).toBeDefined();
    expect(
      admitOrHold(waiting, member, now).state.presence[member.userId]
    ).toBeDefined();
    expect(
      run(waiting, { type: 'admission.decideAll', admit: true }, staff).state
    ).toBe(waiting);
    const admitted = run(
      waiting,
      {
        type: 'admission.decideAll',
        admit: true,
        confirmedEventExpiresAt: state.settings?.eventModeExpiresAt,
      },
      staff
    ).state;
    expect(admitted.presence[guest.userId]).toBeDefined();
    expect(admitted.eventAdmissionAudit?.at(-1)).toMatchObject({
      action: 'admit_all_waiting',
      actorId: staff.userId,
      admitted: 1,
    });
  });

  it('counts one event slot per guest account and requires fresh approval after a tier change', () => {
    const room = eventRoom();
    const eventProof = room.settings?.eventModeExpiresAt;
    const guestToken = { ...guest, guestEventProof: eventProof };
    const waiting = admitOrHold(room, guestToken, now).state;
    const duplicate = token(15, {
      guest: true,
      accountId: guestToken.accountId,
      guestEventProof: eventProof,
    });
    expect(admitOrHold(waiting, duplicate, now).disconnect).toContain(
      duplicate.userId
    );
    const stored = {
      ...room,
      approved: {
        [guest.userId]: {
          userId: guest.userId,
          displayName: 'Guest',
          guest: true as const,
        },
      },
    };
    expect(
      admitOrHold(stored, guestToken, now).state.waiting[guest.userId]
    ).toBeDefined();
    const ordinary = { ...guest, guestTurnstileVerified: true as const };
    const previouslyPresent = admitOrHold(
      {
        ...stored,
        settings: {
          ...stored.settings,
          skipLobby: true,
          allowAnonymousGuests: true,
          shareNotes: false,
        },
      },
      ordinary,
      now
    ).state;
    expect(previouslyPresent.presence[guest.userId]).toBeDefined();
    const downgraded = admitOrHold(previouslyPresent, guestToken, now);
    expect(downgraded.state.presence[guest.userId]).toBeUndefined();
    expect(downgraded.state.waiting[guest.userId]?.eventProof).toBe(eventProof);
    expect(downgraded.disconnect).not.toContain(guest.userId);
    const admitted = run(
      waiting,
      { type: 'admission.decide', userId: guest.userId, admit: true },
      staff
    ).state;
    expect(admitted.approved?.[guest.userId]?.eventProof).toBe(eventProof);
    const noop = run(
      admitted,
      {
        type: 'admission.decideAll',
        admit: true,
        confirmedEventExpiresAt: eventProof,
      },
      staff
    ).state;
    expect(noop.eventAdmissionAudit).toBeUndefined();
    expect(noop.eventActivationAudit).toBe(room.eventActivationAudit);
    const expired = applyMeetRoomCommand(waiting, {
      message: { type: 'admission.decide', userId: guest.userId, admit: true },
      token: staff,
      now: new Date(eventProof!).toISOString(),
    });
    expect(expired.state.waiting[guest.userId]).toBeUndefined();
    expect(expired.disconnect).toContain(guest.userId);
  });

  it('turns off only the confirmed event and keeps event-proof waiters for individual admission', () => {
    const room = eventRoom();
    const expiry = room.settings?.eventModeExpiresAt;
    if (expiry === undefined) throw new Error('Missing event expiry');
    const proof = { ...guest, guestEventProof: expiry };
    const waiting = admitOrHold(room, proof, now).state;
    const disable = {
      type: 'room.settings.update',
      settings: { eventMode: { disable: expiry } },
    } satisfies MeetRealtimeClientMessage;
    expect(run(waiting, disable, host).state).toBe(waiting);
    expect(run(waiting, disable, member).state).toBe(waiting);
    const absentStaff = { ...waiting, presence: {} };
    expect(run(absentStaff, disable, staff).state).toBe(absentStaff);
    const disabled = run(waiting, disable, staff);
    expect(disabled.direct).toContainEqual({
      userId: guest.userId,
      message: { type: 'guest.eventRejoinRequired' },
    });
    const off = disabled.state;
    expect(off.settings?.eventModeExpiresAt).toBeUndefined();
    expect(off.waiting).toBe(waiting.waiting);
    expect(off.eventActivationAudit?.at(-1)).toMatchObject({
      action: 'event_disabled',
      actorId: staff.userId,
      meetingId: staff.meetingId,
      roomId: staff.roomId,
      wsId: staff.wsId,
      expiresAt: expiry,
    });
    expect(run(off, disable, staff).state).toBe(off);

    const normal = token(15, { guest: true });
    expect(
      admitOrHold(off, normal, now).state.waiting[normal.userId]
    ).toBeDefined();
    const skipEnabled = run(off, skip(true), staff).state;
    expect(skipEnabled.waiting[guest.userId]).toBeDefined();
    const checked = token(16, { guest: true, guestTurnstileVerified: true });
    const bothWaiting = admitOrHold(
      admitOrHold(skipEnabled, normal, now).state,
      checked,
      now
    ).state;
    expect(bothWaiting.waiting[checked.userId]).toBeDefined();
    const bulk = run(
      bothWaiting,
      { type: 'admission.decideAll', admit: true },
      staff
    );
    expect(bulk.reply).toContainEqual(
      expect.objectContaining({
        type: 'admission.bulkResult',
        admitted: 1,
        denied: 0,
        remaining: 2,
      })
    );
    expect(bulk.state.presence[checked.userId]).toBeDefined();
    expect(bulk.state.waiting[normal.userId]).toBeDefined();
    expect(bulk.state.waiting[guest.userId]).toBeDefined();
    expect(admitOrHold(off, proof, now).disconnect).toContain(guest.userId);
    const individually = run(
      off,
      { type: 'admission.decide', userId: guest.userId, admit: true },
      staff
    ).state;
    expect(individually.presence[guest.userId]).toBeDefined();
    const ordinaryReconnect = admitOrHold(individually, guest, now).state;
    expect(ordinaryReconnect.waiting[guest.userId]).toBeDefined();
    expect(ordinaryReconnect.presence[guest.userId]).toBeUndefined();
    expect(
      ordinaryReconnect.approved?.[guest.userId]?.admissionEventExpiresAt
    ).toBe(expiry);

    expect(admitOrHold(individually, proof, now).disconnect).toContain(
      guest.userId
    );

    const renewed = applyMeetRoomCommand(off, {
      message: enable,
      token: staff,
      now: new Date(Date.parse(now) + 1).toISOString(),
    }).state;
    expect(renewed.settings?.eventModeExpiresAt).toBe(expiry + 1);
    expect(run(renewed, disable, staff).state).toBe(renewed);
    expect(admitOrHold(renewed, proof, now).disconnect).toContain(guest.userId);
    const decide = {
      type: 'admission.decide',
      userId: guest.userId,
      admit: true,
    } satisfies MeetRealtimeClientMessage;
    for (const [state, at] of [
      [off, new Date(expiry).toISOString()],
      [renewed, new Date(Date.parse(now) + 1).toISOString()],
      [
        { ...off, removedGuests: { [guest.userId]: Date.parse(now) + 60_000 } },
        now,
      ],
    ] as const) {
      const refused = applyMeetRoomCommand(state, {
        message: decide,
        token: staff,
        now: at,
      });
      expect(refused.state.waiting[guest.userId]).toBeUndefined();
      expect(refused.disconnect).toContain(guest.userId);
    }
    const bulkAfterReenable = applyMeetRoomCommand(renewed, {
      message: {
        type: 'admission.decideAll',
        admit: true,
        confirmedEventExpiresAt: expiry + 1,
      },
      token: staff,
      now: new Date(Date.parse(now) + 1).toISOString(),
    });
    expect(bulkAfterReenable.reply).toContainEqual(
      expect.objectContaining({
        type: 'admission.bulkResult',
        admitted: 0,
        denied: 0,
        remaining: 0,
      })
    );
    expect(bulkAfterReenable.disconnect).toContain(guest.userId);
    const naturallyExpired = applyMeetRoomCommand(waiting, {
      message: { ...disable, requestId: 'stale-disable' },
      token: staff,
      now: new Date(expiry).toISOString(),
    });
    expect(naturallyExpired.reply).toContainEqual(
      expect.objectContaining({
        type: 'room.settings',
        requestId: 'stale-disable',
        settings: expect.objectContaining({ eventModeExpiresAt: undefined }),
      })
    );
    expect(naturallyExpired.state.eventActivationAudit).toBe(
      waiting.eventActivationAudit
    );
  });

  it('caps simultaneous waiting and admitted guest connections only during the event', () => {
    let state = eventRoom();
    for (let n = 10; n < 90; n++) {
      const candidate = token(n, {
        guest: true,
        guestEventProof: state.settings?.eventModeExpiresAt,
      });
      state = admitOrHold(state, candidate, now).state;
    }
    expect(Object.keys(state.waiting)).toHaveLength(80);
    const last = token(90, {
      guest: true,
      guestEventProof: state.settings?.eventModeExpiresAt,
    });
    expect(admitOrHold(state, last, now).disconnect).toContain(last.userId);
    const afterExpiry = new Date(
      state.settings!.eventModeExpiresAt!
    ).toISOString();
    expect(admitOrHold(state, last, afterExpiry).disconnect).toContain(
      last.userId
    );
    const regularGuest = token(90, { guest: true });
    expect(
      admitOrHold(state, regularGuest, afterExpiry).state.waiting[last.userId]
    ).toBeDefined();
  });
});
