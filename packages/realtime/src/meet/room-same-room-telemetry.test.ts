import { describe, expect, it, vi } from 'vitest';
import {
  admitOrHold,
  applyMeetRoomCommand,
  applySameRoomTelemetryCommand,
  createMeetRoomSnapshot,
  createMeetRoomSocketDelivery,
  createMeetSnapshotWriteGate,
  emitEndedSameRoomAudioTelemetry,
  getMeetRealtimeScopesForRole,
  isSameRoomAudioTokenEligible,
  MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS,
  MEET_SAME_ROOM_TELEMETRY_MAX_REPORTS,
  type MeetRealtimeTokenPayload,
  meetRealtimeClientMessageSchema,
  meetRealtimeTokenPayloadSchema,
  releaseParticipant,
  summarizeSameRoomAudioTelemetry,
} from './index';
import { endMeetRoom } from './room-ending';
import { roomService } from './room-service';

const BASE_MS = Date.parse('2026-11-29T04:00:00.000Z');
const iso = (offsetMs = 0) => new Date(BASE_MS + offsetMs).toISOString();

function uuid(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function makeToken(
  index: number,
  options: {
    role?: 'host' | 'speaker' | 'viewer';
    sameRoomAudioStaff?: boolean;
    server?: boolean;
  } = {}
): MeetRealtimeTokenPayload {
  const role = options.role ?? 'speaker';
  const userId = uuid(index);
  return meetRealtimeTokenPayloadSchema.parse({
    accountId: userId,
    admission: 'open',
    displayName: `Person ${index}`,
    exp: Math.floor(BASE_MS / 1000) + 3600,
    limits: { maxPublishers: 8, maxParticipants: 50 },
    meetingId: uuid(900),
    participantKind: 'member',
    role,
    roomId: 'ws:meeting-telemetry',
    ...(options.sameRoomAudioStaff
      ? { sameRoomAudioStaff: true as const }
      : {}),
    scopes: [
      ...getMeetRealtimeScopesForRole(role),
      ...(options.server ? ['meet:server'] : []),
    ],
    userId,
    wsId: uuid(901),
  });
}

const STAFF_TRIAL = { attendance: false, timer: false, sameRoomAudio: true };
const DISABLED = { attendance: false, timer: false, sameRoomAudio: false };

describe('same-room audio trial telemetry', () => {
  it('validates bounded telemetry client messages and rejects unknown error categories', () => {
    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.telemetry',
        delta: {
          overlapGrouped: 1,
          overlapUngrouped: 2,
          mutePolicyConflicts: 1,
          clientErrors: { invalid_code: 1, mute_enforce_failed: 2 },
        },
      }).success
    ).toBe(true);

    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.telemetry',
        delta: {
          overlapGrouped: 21,
        },
      }).success
    ).toBe(false);

    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.telemetry',
        delta: {
          clientErrors: { raw_stack_trace: 1 },
        },
      }).success
    ).toBe(false);

    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'sameRoomAudio.telemetry',
        delta: {
          userId: uuid(1),
        },
      }).success
    ).toBe(false);
  });

  it('refuses telemetry reports with zero writes when disabled or non-staff', () => {
    const staff = makeToken(1, { role: 'host', sameRoomAudioStaff: true });
    const nonStaff = makeToken(2, {
      role: 'speaker',
      sameRoomAudioStaff: false,
    });
    let state = admitOrHold(
      createMeetRoomSnapshot(),
      staff,
      iso(0),
      STAFF_TRIAL
    ).state;
    state = admitOrHold(state, nonStaff, iso(10), STAFF_TRIAL).state;

    const writeGate = createMeetSnapshotWriteGate(15_000, () => BASE_MS);

    const disabledRes = applySameRoomTelemetryCommand(
      state,
      {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 1 },
        requestId: 'd1',
      },
      staff,
      iso(100),
      DISABLED
    );
    expect(disabledRes?.state).toBe(state);
    expect(disabledRes?.broadcast).toEqual([]);
    expect(disabledRes?.reply).toEqual([
      { type: 'error', error: 'same_room_audio_disabled', requestId: 'd1' },
    ]);
    expect(writeGate(state, disabledRes!)).toBe(true);

    const nonStaffRes = applySameRoomTelemetryCommand(
      state,
      {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 1 },
        requestId: 's1',
      },
      nonStaff,
      iso(200),
      STAFF_TRIAL
    );
    expect(nonStaffRes?.state).toBe(state);
    expect(nonStaffRes?.broadcast).toEqual([]);
    expect(nonStaffRes?.reply).toEqual([
      { type: 'error', error: 'same_room_audio_staff_only', requestId: 's1' },
    ]);
    expect(writeGate(state, nonStaffRes!)).toBe(true);
  });

  it('tracks joins, group size, leaves, primary failovers, manual claims, and client deltas with zero PII', () => {
    const alice = makeToken(1, { role: 'host', sameRoomAudioStaff: true });
    const bob = makeToken(2, { role: 'speaker', sameRoomAudioStaff: true });
    const carol = makeToken(3, { role: 'speaker', sameRoomAudioStaff: true });

    let state = admitOrHold(
      createMeetRoomSnapshot(),
      alice,
      iso(0),
      STAFF_TRIAL
    ).state;
    state = admitOrHold(state, bob, iso(10), STAFF_TRIAL).state;
    state = admitOrHold(state, carol, iso(20), STAFF_TRIAL).state;

    // Ungrouped overlap baseline before joining a group.
    state = applyMeetRoomCommand(state, {
      message: {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 2 },
      },
      now: iso(100),
      token: bob,
      classFeatures: STAFF_TRIAL,
    }).state;

    // Alice creates group -> size 1.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(200),
      token: alice,
      classFeatures: STAFF_TRIAL,
    }).state;
    // Idempotent re-join must not increment counts.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(300),
      token: alice,
      classFeatures: STAFF_TRIAL,
    }).state;

    // Bob and Carol join -> sizes 2 and 3.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(400),
      token: bob,
      classFeatures: STAFF_TRIAL,
    }).state;
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(500),
      token: carol,
      classFeatures: STAFF_TRIAL,
    }).state;

    // Bob claims primary manually.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.claimPrimary' },
      now: iso(2_000),
      token: bob,
      classFeatures: STAFF_TRIAL,
    }).state;

    // Bob disconnects -> automatic primary failover to Alice.
    state = releaseParticipant(
      state,
      bob.userId,
      bob.roomId,
      iso(3_000),
      STAFF_TRIAL
    ).state;

    // Carol reports grouped overlap, a mute-policy conflict, and a client error.
    state = applyMeetRoomCommand(state, {
      message: {
        type: 'sameRoomAudio.telemetry',
        delta: {
          overlapGrouped: 1,
          mutePolicyConflicts: 1,
          clientErrors: { mute_enforce_failed: 1, invalid_code: 2 },
        },
      },
      now: iso(4_000),
      token: carol,
      classFeatures: STAFF_TRIAL,
    }).state;

    // Carol leaves explicitly.
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.leave' },
      now: iso(5_000),
      token: carol,
      classFeatures: STAFF_TRIAL,
    }).state;

    const summary = summarizeSameRoomAudioTelemetry(
      state.sameRoomAudioTelemetry,
      state.sameRoomAudioGroups
    );
    expect(summary).toEqual({
      groupCreates: 1,
      groupJoins: 3,
      groupLeaves: 2,
      peakGroupSize: 3,
      peakActiveGroups: 1,
      avgGroupSizeOnJoin: 2,
      activeGroupCount: 1,
      activeGroupedMembers: 1,
      primaryFailovers: 1,
      manualPrimaryClaims: 1,
      overlapDetectionsGrouped: 1,
      overlapDetectionsUngrouped: 2,
      mutePolicyConflicts: 1,
      clientErrorTotal: 3,
      clientErrors: { mute_enforce_failed: 1, invalid_code: 2 },
      clientReportsAccepted: 2,
      regressionSignals: 5,
      firstEventAt: iso(100),
      lastEventAt: iso(5_000),
    });

    // Privacy invariant: serialized summary contains zero IDs, names, or pairing codes.
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain(alice.userId);
    expect(serialized).not.toContain(bob.userId);
    expect(serialized).not.toContain(carol.userId);
    expect(serialized).not.toContain('Person');
    expect(serialized).not.toContain('ROOM42');

    // Room ending retains aggregate counters and emits structured log at most once.
    const ended = endMeetRoom(state, iso(6_000), STAFF_TRIAL);
    expect(ended.sameRoomAudioGroups).toBeUndefined();
    expect(ended.lastSameRoomTelemetryAt).toBeUndefined();
    expect(ended.sameRoomAudioTelemetry?.groupJoins).toBe(3);

    const logSpy = vi.fn();
    const emittedOnce = emitEndedSameRoomAudioTelemetry(ended, logSpy);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0]?.[0]).toBe('meet.same_room_audio.telemetry');
    expect(JSON.stringify(logSpy.mock.calls[0]?.[1])).not.toContain('ROOM42');
    expect(JSON.stringify(logSpy.mock.calls[0]?.[1])).not.toContain(
      alice.userId
    );
    const emittedTwice = emitEndedSameRoomAudioTelemetry(emittedOnce, logSpy);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(emittedTwice).toBe(emittedOnce);
  });

  it('enforces per-device rate limits and the per-room report ceiling with zero writes on refusal', () => {
    const alice = makeToken(1, { role: 'host', sameRoomAudioStaff: true });
    let state = admitOrHold(
      createMeetRoomSnapshot(),
      alice,
      iso(0),
      STAFF_TRIAL
    ).state;

    // Empty delta is a zero-write no-op.
    const empty = applySameRoomTelemetryCommand(
      state,
      { type: 'sameRoomAudio.telemetry', delta: {} },
      alice,
      iso(100),
      STAFF_TRIAL
    );
    expect(empty?.state).toBe(state);

    // First report accepted.
    const first = applySameRoomTelemetryCommand(
      state,
      {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 1 },
      },
      alice,
      iso(1_000),
      STAFF_TRIAL
    );
    expect(first?.state.sameRoomAudioTelemetry?.clientReportsAccepted).toBe(1);
    state = first!.state;

    // Second report within 10 s is rate-limited with zero state mutation.
    const limited = applySameRoomTelemetryCommand(
      state,
      {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 1 },
        requestId: 'rl1',
      },
      alice,
      iso(1_000 + MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS - 1),
      STAFF_TRIAL
    );
    expect(limited?.state).toBe(state);
    expect(limited?.reply).toEqual([
      {
        type: 'error',
        error: 'same_room_telemetry_rate_limited',
        requestId: 'rl1',
      },
    ]);

    // Reach room cap (64 reports total) and confirm report 65 is refused with zero mutation.
    let t = 1_000;
    for (let i = 1; i < MEET_SAME_ROOM_TELEMETRY_MAX_REPORTS; i++) {
      t += MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS;
      const accepted = applySameRoomTelemetryCommand(
        state,
        {
          type: 'sameRoomAudio.telemetry',
          delta: { overlapUngrouped: 1 },
        },
        alice,
        iso(t),
        STAFF_TRIAL
      );
      expect(accepted?.reply).toEqual([]);
      state = accepted!.state;
    }
    expect(state.sameRoomAudioTelemetry?.clientReportsAccepted).toBe(
      MEET_SAME_ROOM_TELEMETRY_MAX_REPORTS
    );

    const capped = applySameRoomTelemetryCommand(
      state,
      {
        type: 'sameRoomAudio.telemetry',
        delta: { overlapUngrouped: 1 },
        requestId: 'cap1',
      },
      alice,
      iso(t + MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS),
      STAFF_TRIAL
    );
    expect(capped?.state).toBe(state);
    expect(capped?.reply).toEqual([
      { type: 'error', error: 'same_room_telemetry_limit', requestId: 'cap1' },
    ]);
  });

  it('authorizes staff/host telemetry reads over WS and room-service and hides group state from non-staff sockets', () => {
    const host = makeToken(1, {
      role: 'host',
      sameRoomAudioStaff: true,
      server: true,
    });
    const staffViewer = makeToken(2, {
      role: 'speaker',
      sameRoomAudioStaff: true,
      server: true,
    });
    const nonStaff = makeToken(3, {
      role: 'speaker',
      sameRoomAudioStaff: false,
      server: true,
    });

    let state = admitOrHold(
      createMeetRoomSnapshot(),
      host,
      iso(0),
      STAFF_TRIAL
    ).state;
    state = admitOrHold(state, staffViewer, iso(10), STAFF_TRIAL).state;
    state = admitOrHold(state, nonStaff, iso(20), STAFF_TRIAL).state;
    state = applyMeetRoomCommand(state, {
      message: { type: 'sameRoomAudio.join', code: 'ROOM42' },
      now: iso(100),
      token: host,
      classFeatures: STAFF_TRIAL,
    }).state;

    // WS read: non-staff denied, staff allowed.
    const wsDenied = applySameRoomTelemetryCommand(
      state,
      { type: 'sameRoomAudio.telemetry.read', requestId: 'ws1' },
      nonStaff,
      iso(200),
      STAFF_TRIAL
    );
    expect(wsDenied?.reply).toEqual([
      { type: 'error', error: 'permission_denied', requestId: 'ws1' },
    ]);
    const wsAllowed = applySameRoomTelemetryCommand(
      state,
      { type: 'sameRoomAudio.telemetry.read', requestId: 'ws2' },
      staffViewer,
      iso(200),
      STAFF_TRIAL
    );
    expect(wsAllowed?.reply[0]).toMatchObject({
      type: 'sameRoomAudio.telemetry.summary',
      requestId: 'ws2',
      summary: expect.objectContaining({ groupCreates: 1, groupJoins: 1 }),
    });

    // Room-service read: non-staff non-host forbidden, non-host staff allowed, host costs includes sameRoomAudio.
    expect(
      roomService(state, nonStaff, { action: 'sameRoomAudio.telemetry.read' })
        .status
    ).toBe(403);
    const staffSvc = roomService(state, staffViewer, {
      action: 'sameRoomAudio.telemetry.read',
    });
    expect(staffSvc.status).toBeUndefined();
    expect(staffSvc.body).toMatchObject({
      sameRoomAudio: expect.objectContaining({ groupCreates: 1 }),
    });
    const costsSvc = roomService(state, host, { action: 'costs' });
    expect(costsSvc.body).toMatchObject({
      sameRoomAudio: expect.objectContaining({ groupCreates: 1 }),
    });

    // Socket delivery filters sameRoomAudio.state away from non-staff sockets.
    const sentToStaff: string[] = [];
    const sentToNonStaff: string[] = [];
    const makeSocket = (token: MeetRealtimeTokenPayload, bucket: string[]) => ({
      readyState: 1,
      send: (msg: string) => bucket.push(msg),
      close: () => {},
      deserializeAttachment: () => ({ token }),
      serializeAttachment: () => {},
    });
    const staffSocket = makeSocket(staffViewer, sentToStaff);
    const nonStaffSocket = makeSocket(nonStaff, sentToNonStaff);
    const delivery = createMeetRoomSocketDelivery({
      sockets: () => [staffSocket, nonStaffSocket],
      read: () => state,
      fullPresence: () => ({
        type: 'presence',
        roomId: host.roomId,
        presence: [],
      }),
      announcements: () => [],
      allowSameRoomAudio: (token) =>
        isSameRoomAudioTokenEligible(STAFF_TRIAL, token),
    });
    delivery.broadcast([
      {
        type: 'sameRoomAudio.state',
        groups: state.sameRoomAudioGroups ?? [],
      },
    ]);
    expect(sentToStaff).toHaveLength(1);
    expect(sentToNonStaff).toHaveLength(0);
  });
});
