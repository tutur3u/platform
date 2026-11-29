import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  applyMeetRoomCommand,
  applySameRoomAudioCommand,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  MEET_SAME_ROOM_AUDIO_ENV,
  MEET_SAME_ROOM_AUDIO_STAFF_ONLY_ENV,
  MEET_SAME_ROOM_COMMAND_INTERVAL_MS,
  MEET_SAME_ROOM_MAX_GROUPS,
  MEET_SAME_ROOM_MAX_MEMBERS,
  type MeetRealtimeTokenPayload,
  isSameRoomAudioTokenEligible,
  meetClassFeatures,
  meetRealtimeClientMessageSchema,
  meetRealtimeTokenPayloadSchema,
  meetSameRoomAudioEnabled,
  meetSameRoomAudioStaffOnly,
  releaseParticipant,
} from './index';

const BASE_MS = Date.parse('2026-11-29T03:00:00.000Z');
const iso = (offsetMs = 0) => new Date(BASE_MS + offsetMs).toISOString();

function uuid(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function makeToken(
  index: number,
  role: 'host' | 'speaker' | 'viewer' = 'speaker',
  admission: 'open' | 'lobby' = 'open',
  maxPublishers = 8,
  sameRoomAudioStaff = true
): MeetRealtimeTokenPayload {
  const userId = uuid(index);
  return meetRealtimeTokenPayloadSchema.parse({
    accountId: userId,
    admission,
    displayName: `User ${index}`,
    exp: Math.floor(BASE_MS / 1000) + 3600,
    limits: { maxPublishers, maxParticipants: Math.max(maxPublishers, 50) },
    meetingId: uuid(900),
    participantKind: 'member',
    role,
    roomId: 'ws:meeting-same-room',
    ...(sameRoomAudioStaff ? { sameRoomAudioStaff: true as const } : {}),
    scopes: getMeetRealtimeScopesForRole(role),
    userId,
    wsId: uuid(901),
  });
}

const ENABLED = { attendance: false, timer: false, sameRoomAudio: true };
const GA_ENABLED = {
  attendance: false,
  timer: false,
  sameRoomAudio: true,
  sameRoomAudioStaffOnly: false,
};
const DISABLED = { attendance: false, timer: false, sameRoomAudio: false };

describe('same-room audio feature flag and stop fence', () => {
  it('defaults to off unless MEET_SAME_ROOM_AUDIO_ENABLED is exact string true', () => {
    expect(MEET_SAME_ROOM_AUDIO_ENV).toBe('MEET_SAME_ROOM_AUDIO_ENABLED');
    expect(meetSameRoomAudioEnabled(undefined)).toBe(false);
    expect(meetSameRoomAudioEnabled({})).toBe(false);
    expect(
      meetSameRoomAudioEnabled({ MEET_SAME_ROOM_AUDIO_ENABLED: 'false' })
    ).toBe(false);
    expect(
      meetSameRoomAudioEnabled({ MEET_SAME_ROOM_AUDIO_ENABLED: '1' })
    ).toBe(false);
    expect(
      meetSameRoomAudioEnabled({ MEET_SAME_ROOM_AUDIO_ENABLED: 'TRUE' })
    ).toBe(false);
    expect(
      meetSameRoomAudioEnabled({ MEET_SAME_ROOM_AUDIO_ENABLED: 'true' })
    ).toBe(true);
    expect(
      meetClassFeatures({ MEET_SAME_ROOM_AUDIO_ENABLED: 'true' }).sameRoomAudio
    ).toBe(true);
    expect(
      meetClassFeatures({ MEET_SAME_ROOM_AUDIO_ENABLED: 'false' }).sameRoomAudio
    ).toBeUndefined();
  });

  it('refuses same-room commands with zero writes or broadcasts while off', () => {
    const alice = makeToken(1, 'host');
    const admitted = admitOrHold(
      createMeetRoomSnapshot(),
      alice,
      iso(0),
      DISABLED
    );
    expect(admitted.reply[0]).toMatchObject({
      type: 'ready',
      sameRoomAudioEnabled: false,
    });
    expect(admitted.reply[0]).not.toHaveProperty('sameRoomAudioGroups');

    const refused = applyMeetRoomCommand(admitted.state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'r1' },
      now: iso(100),
      token: alice,
      classFeatures: DISABLED,
    });
    expect(refused.state.sameRoomAudioGroups).toBeUndefined();
    expect(refused.state.lastSameRoomAudioAt).toBeUndefined();
    expect(refused.broadcast).toEqual([]);
    expect(refused.reply).toEqual([
      {
        type: 'error',
        error: 'same_room_audio_disabled',
        requestId: 'r1',
      },
    ]);
    // Direct handler call preserves exact snapshot reference (zero state mutation).
    const directRefused = applySameRoomAudioCommand(
      admitted.state,
      { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'r1' },
      alice,
      iso(100),
      DISABLED
    );
    expect(directRefused?.state).toBe(admitted.state);
  });

  it('defaults MEET_SAME_ROOM_AUDIO_STAFF_ONLY to true and denies non-staff tokens until GA', () => {
    expect(MEET_SAME_ROOM_AUDIO_STAFF_ONLY_ENV).toBe(
      'MEET_SAME_ROOM_AUDIO_STAFF_ONLY'
    );
    expect(meetSameRoomAudioStaffOnly(undefined)).toBe(true);
    expect(meetSameRoomAudioStaffOnly({})).toBe(true);
    expect(
      meetSameRoomAudioStaffOnly({ MEET_SAME_ROOM_AUDIO_STAFF_ONLY: 'true' })
    ).toBe(true);
    expect(
      meetSameRoomAudioStaffOnly({ MEET_SAME_ROOM_AUDIO_STAFF_ONLY: '0' })
    ).toBe(true);
    expect(
      meetSameRoomAudioStaffOnly({ MEET_SAME_ROOM_AUDIO_STAFF_ONLY: 'FALSE' })
    ).toBe(true);
    expect(
      meetSameRoomAudioStaffOnly({ MEET_SAME_ROOM_AUDIO_STAFF_ONLY: 'false' })
    ).toBe(false);

    const nonStaff = makeToken(10, 'speaker', 'open', 8, false);
    const staff = makeToken(11, 'speaker', 'open', 8, true);
    expect(isSameRoomAudioTokenEligible(ENABLED, nonStaff)).toBe(false);
    expect(isSameRoomAudioTokenEligible(ENABLED, staff)).toBe(true);
    expect(isSameRoomAudioTokenEligible(GA_ENABLED, nonStaff)).toBe(true);

    const admitted = admitOrHold(
      createMeetRoomSnapshot(),
      nonStaff,
      iso(0),
      ENABLED
    );
    expect(admitted.reply[0]).toMatchObject({
      type: 'ready',
      sameRoomAudioEnabled: false,
    });
    expect(admitted.reply[0]).not.toHaveProperty('sameRoomAudioGroups');

    const refused = applySameRoomAudioCommand(
      admitted.state,
      { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'ns1' },
      nonStaff,
      iso(100),
      ENABLED
    );
    expect(refused?.state).toBe(admitted.state);
    expect(refused?.broadcast).toEqual([]);
    expect(refused?.reply).toEqual([
      {
        type: 'error',
        error: 'same_room_audio_staff_only',
        requestId: 'ns1',
      },
    ]);

    const gaAllowed = applySameRoomAudioCommand(
      admitted.state,
      { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'ga1' },
      nonStaff,
      iso(200),
      GA_ENABLED
    );
    expect(gaAllowed?.state.sameRoomAudioGroups).toHaveLength(1);
  });

  it('acts as a durable stop fence if flipped off mid-call', () => {
    const alice = makeToken(1, 'host');
    const bob = makeToken(2, 'speaker');
    let state = admitOrHold(
      createMeetRoomSnapshot(),
      alice,
      iso(0),
      ENABLED
    ).state;
    state = admitOrHold(state, bob, iso(10), ENABLED).state;
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(20),
      token: alice,
      classFeatures: ENABLED,
    }).state;
    expect(state.sameRoomAudioGroups).toHaveLength(1);

    // Flip flag off mid-call: new join is refused without modifying groups or broadcasting.
    const fenced = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'r2' },
      now: iso(2000),
      token: bob,
      classFeatures: DISABLED,
    });
    expect(fenced.state.sameRoomAudioGroups).toBe(state.sameRoomAudioGroups);
    expect(fenced.state.lastSameRoomAudioAt).toBe(state.lastSameRoomAudioAt);
    expect(fenced.broadcast).toEqual([]);
    expect(fenced.reply[0]).toMatchObject({
      type: 'error',
      error: 'same_room_audio_disabled',
    });
  });
});

describe('same-room audio grouping state machine', () => {
  it('validates and normalizes pairing codes in the client message schema', () => {
    const parsed = meetRealtimeClientMessageSchema.parse({
      type: 'sameRoomAudio.join',
      code: '  room42  ',
    });
    expect(parsed).toEqual({ type: 'sameRoomAudio.join', code: 'ROOM42' });

    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.join',
        code: 'abc',
      }).success
    ).toBe(false);
    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.join',
        code: 'ROOM-42!',
      }).success
    ).toBe(false);
  });

  it('groups devices under one primary, handles late joiners, failover, handoff, and leave', () => {
    const alice = makeToken(1, 'host');
    const bob = makeToken(2, 'speaker');
    const carol = makeToken(3, 'speaker');

    let state = admitOrHold(
      createMeetRoomSnapshot(),
      alice,
      iso(0),
      ENABLED
    ).state;
    state = admitOrHold(state, bob, iso(100), ENABLED).state;

    // Alice creates group ROOM42 -> Alice is primary.
    const created = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'c1' },
      now: iso(200),
      token: alice,
      classFeatures: ENABLED,
    });
    state = created.state;
    expect(state.sameRoomAudioGroups).toEqual([
      {
        code: 'ROOM42',
        primaryUserId: alice.userId,
        memberUserIds: [alice.userId],
        createdAt: iso(200),
      },
    ]);
    expect(created.broadcast).toEqual([
      { type: 'sameRoomAudio.state', groups: state.sameRoomAudioGroups },
    ]);

    // Idempotent re-join does zero group writes and zero broadcasts.
    const reJoin = applySameRoomAudioCommand(
      state,
      { type: 'sameRoomAudio.join', code: 'ROOM42', requestId: 'c2' },
      alice,
      iso(250),
      ENABLED
    );
    expect(reJoin?.state).toBe(state);
    expect(reJoin?.broadcast).toEqual([]);

    // Bob joins ROOM42 -> Alice stays primary, Bob is companion.
    const bobJoined = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(300),
      token: bob,
      classFeatures: ENABLED,
    });
    state = bobJoined.state;
    expect(state.sameRoomAudioGroups?.[0]).toMatchObject({
      code: 'ROOM42',
      primaryUserId: alice.userId,
      memberUserIds: [alice.userId, bob.userId],
    });

    // Late joiner Carol connects and receives existing groups on ready.
    const carolAdmitted = admitOrHold(state, carol, iso(400), ENABLED);
    state = carolAdmitted.state;
    expect(carolAdmitted.reply[0]).toMatchObject({
      type: 'ready',
      sameRoomAudioEnabled: true,
      sameRoomAudioGroups: state.sameRoomAudioGroups,
    });

    // Carol joins ROOM42 as companion.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(500),
      token: carol,
      classFeatures: ENABLED,
    }).state;
    expect(state.sameRoomAudioGroups?.[0]?.memberUserIds).toEqual([
      alice.userId,
      bob.userId,
      carol.userId,
    ]);

    // Bob claims primary after pacing window -> Bob becomes primary.
    const claimed = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.claimPrimary', requestId: 'p1' },
      now: iso(300 + MEET_SAME_ROOM_COMMAND_INTERVAL_MS),
      token: bob,
      classFeatures: ENABLED,
    });
    state = claimed.state;
    expect(state.sameRoomAudioGroups?.[0]?.primaryUserId).toBe(bob.userId);

    // Bob disconnects -> automatic failover elects Alice (first remaining member).
    const released = releaseParticipant(
      state,
      bob.userId,
      bob.roomId,
      iso(2000),
      ENABLED
    );
    state = released.state;
    expect(state.sameRoomAudioGroups?.[0]).toMatchObject({
      code: 'ROOM42',
      primaryUserId: alice.userId,
      memberUserIds: [alice.userId, carol.userId],
    });
    expect(
      released.broadcast.some((msg) => msg.type === 'sameRoomAudio.state')
    ).toBe(true);

    // Carol taps leave -> leaves immediately (not rate-limited), Alice stays solo in group.
    const carolLeft = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.leave', requestId: 'l1' },
      now: iso(2100),
      token: carol,
      classFeatures: ENABLED,
    });
    state = carolLeft.state;
    expect(state.sameRoomAudioGroups?.[0]?.memberUserIds).toEqual([
      alice.userId,
    ]);

    // Repeated leave by ungrouped Carol is an idempotent no-op.
    const repeatLeave = applySameRoomAudioCommand(
      state,
      { type: 'sameRoomAudio.leave' },
      carol,
      iso(2150),
      ENABLED
    );
    expect(repeatLeave?.state).toBe(state);
    expect(repeatLeave?.broadcast).toEqual([]);

    // Alice leaves -> empty group is deleted cleanly.
    const aliceLeft = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.leave' },
      now: iso(2200),
      token: alice,
      classFeatures: ENABLED,
    });
    expect(aliceLeft.state.sameRoomAudioGroups).toEqual([]);
  });

  it('delivers active groups to waiting guests once admitted and clears groups on room end', () => {
    const host = makeToken(1, 'host');
    const guest = makeToken(2, 'speaker', 'lobby');
    let state = admitOrHold(
      createMeetRoomSnapshot(),
      host,
      iso(0),
      ENABLED
    ).state;
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'CONF01' },
      now: iso(100),
      token: host,
      classFeatures: ENABLED,
    }).state;

    const held = admitOrHold(state, guest, iso(200), ENABLED);
    state = held.state;
    expect(held.reply[0]).toMatchObject({
      type: 'ready',
      admission: 'waiting',
      sameRoomAudioEnabled: true,
    });
    expect(held.reply[0]).not.toHaveProperty('sameRoomAudioGroups');

    const decided = applyMeetRoomCommand(state, {
      message: {
        type: 'admission.decide',
        userId: guest.userId,
        admit: true,
      },
      now: iso(300),
      token: host,
      classFeatures: ENABLED,
    });
    expect(
      decided.direct.some(
        (item) =>
          item.userId === guest.userId &&
          item.message.type === 'sameRoomAudio.state' &&
          item.message.groups[0]?.code === 'CONF01'
      )
    ).toBe(true);

    const ended = applyMeetRoomCommand(decided.state, {
      message: { type: 'room.end' },
      now: iso(400),
      token: host,
      classFeatures: ENABLED,
    }).state;
    expect(ended.sameRoomAudioGroups).toBeUndefined();
    expect(ended.lastSameRoomAudioAt).toBeUndefined();
  });

  it('enforces group count, member count, pacing, and viewer primary bounds', () => {
    let state = createMeetRoomSnapshot();
    const tokens: MeetRealtimeTokenPayload[] = [];
    for (let i = 1; i <= MEET_SAME_ROOM_MAX_MEMBERS + 2; i++) {
      const tok = makeToken(i, i === 1 ? 'host' : 'speaker', 'open', 50);
      tokens.push(tok);
      state = admitOrHold(state, tok, iso(i), ENABLED).state;
    }

    // Pacing blocks rapid group switches within 1s.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM01' },
      now: iso(1000),
      token: tokens[0]!,
      classFeatures: ENABLED,
    }).state;
    const rapid = applyMeetRoomCommand(state, {
      message: {
        type: 'sameRoomAudio.join',
        code: 'ROOM02',
        requestId: 'fast',
      },
      now: iso(1200),
      token: tokens[0]!,
      classFeatures: ENABLED,
    });
    expect(rapid.reply[0]).toMatchObject({
      type: 'error',
      error: 'same_room_rate_limited',
    });

    // Member cap enforced at MEET_SAME_ROOM_MAX_MEMBERS.
    for (let i = 1; i < MEET_SAME_ROOM_MAX_MEMBERS; i++) {
      state = applyMeetRoomCommand(state, {
        message: { type: 'sameRoomAudio.join', code: 'ROOM01' },
        now: iso(2000 + i),
        token: tokens[i]!,
        classFeatures: ENABLED,
      }).state;
    }
    expect(state.sameRoomAudioGroups?.[0]?.memberUserIds).toHaveLength(
      MEET_SAME_ROOM_MAX_MEMBERS
    );
    const overflowMember = applyMeetRoomCommand(state, {
      message: {
        type: 'sameRoomAudio.join',
        code: 'ROOM01',
        requestId: 'full',
      },
      now: iso(5000),
      token: tokens[MEET_SAME_ROOM_MAX_MEMBERS]!,
      classFeatures: ENABLED,
    });
    expect(overflowMember.reply[0]).toMatchObject({
      type: 'error',
      error: 'same_room_member_limit',
    });

    // Group count cap enforced at MEET_SAME_ROOM_MAX_GROUPS.
    let multiState = createMeetRoomSnapshot();
    for (let g = 1; g <= MEET_SAME_ROOM_MAX_GROUPS + 1; g++) {
      const tok = makeToken(100 + g, g === 1 ? 'host' : 'speaker', 'open', 50);
      multiState = admitOrHold(multiState, tok, iso(g), ENABLED).state;
      const res = applyMeetRoomCommand(multiState, {
        message: {
          type: 'sameRoomAudio.join',
          code: `ROOM0${g}`,
          requestId: `g-${g}`,
        },
        now: iso(1000 + g),
        token: tok,
        classFeatures: ENABLED,
      });
      if (g <= MEET_SAME_ROOM_MAX_GROUPS) {
        multiState = res.state;
      } else {
        expect(res.reply[0]).toMatchObject({
          type: 'error',
          error: 'same_room_group_limit',
        });
      }
    }
    expect(multiState.sameRoomAudioGroups).toHaveLength(
      MEET_SAME_ROOM_MAX_GROUPS
    );

    // Viewers cannot claim primary capture role.
    const host = makeToken(201, 'host');
    const viewer = makeToken(202, 'viewer');
    let viewerState = admitOrHold(
      createMeetRoomSnapshot(),
      host,
      iso(0),
      ENABLED
    ).state;
    viewerState = admitOrHold(viewerState, viewer, iso(10), ENABLED).state;
    viewerState = applyMeetRoomCommand(viewerState, {
      message: { type: 'sameRoomAudio.join', code: 'VIEW01' },
      now: iso(20),
      token: host,
      classFeatures: ENABLED,
    }).state;
    viewerState = applyMeetRoomCommand(viewerState, {
      message: { type: 'sameRoomAudio.join', code: 'VIEW01' },
      now: iso(30),
      token: viewer,
      classFeatures: ENABLED,
    }).state;
    const deniedClaim = applyMeetRoomCommand(viewerState, {
      message: { type: 'sameRoomAudio.claimPrimary', requestId: 'v1' },
      now: iso(2000),
      token: viewer,
      classFeatures: ENABLED,
    });
    expect(deniedClaim.reply[0]).toMatchObject({
      type: 'error',
      error: 'permission_denied',
    });
  });
});
