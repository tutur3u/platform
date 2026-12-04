import { describe, expect, it } from 'vitest';
import {
  type MeetRealtimeTokenPayload,
  meetRoomLimitsSchema,
} from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import {
  DEFAULT_PROGRAMMING_ACCESS,
  nextProgrammingAccess,
  programmingCapabilities,
  revokedProgrammingEditors,
} from './room-programming-access';
import { type RoomServiceState, roomService } from './room-service';

const HOST = '00000000-0000-4000-8000-0000000000a1';
const ADMIN = '00000000-0000-4000-8000-0000000000a2';
const LEARNER = '00000000-0000-4000-8000-0000000000a3';
const OTHER = '00000000-0000-4000-8000-0000000000a4';
const now = new Date('2026-12-04T17:00:00.000Z').toISOString();

function token(
  userId: string,
  role: 'host' | 'speaker',
  extra: Partial<MeetRealtimeTokenPayload> = {}
) {
  return {
    accountId: userId,
    userId,
    role,
    roomId: 'room',
    displayName: `Person ${userId.slice(-2)}`,
    scopes: ['meet:server'],
    limits: meetRoomLimitsSchema.parse({}),
    ...extra,
  } as MeetRealtimeTokenPayload;
}
const host = token(HOST, 'host');
const admin = token(ADMIN, 'speaker', {
  scopes: ['meet:server', MEET_CLASS_COHOST_SCOPE],
});
const learner = token(LEARNER, 'speaker');
const other = token(OTHER, 'speaker');

function room(): RoomServiceState {
  const snapshot = createMeetRoomSnapshot();
  return {
    ...snapshot,
    roomAdmins: [ADMIN],
    presence: Object.fromEntries(
      [host, admin, learner, other].map((person) => [
        person.userId,
        createMeetPresence(person, now),
      ])
    ),
    settings: {
      shareNotes: false,
      programming: {
        kind: 'playground',
        id: '00000000-0000-4000-8000-0000000000b1',
        language: 'python',
      },
    },
  };
}

function apply(
  state: RoomServiceState,
  actor: MeetRealtimeTokenPayload,
  input: unknown
) {
  return roomService(state, actor, input);
}

describe('Co-programming default permissions', () => {
  it('lets hosts and room admins edit, run and show cursors', () => {
    for (const actor of [host, admin]) {
      expect(
        apply(room(), actor, { action: 'programming.read' }).body
      ).toMatchObject({
        capabilities: { admin: true, edit: true, run: true, cursors: true },
      });
    }
  });

  it('keeps everyone else view-only', () => {
    expect(
      apply(room(), learner, { action: 'programming.read' }).body
    ).toMatchObject({
      capabilities: { admin: false, edit: false, run: false, cursors: false },
    });
  });

  it('rejects a run receipt from someone without run permission', () => {
    const result = apply(room(), learner, {
      action: 'programming.run',
      projectId: '00000000-0000-4000-8000-0000000000b1',
      runId: '00000000-0000-4000-8000-0000000000c1',
      startedAt: 1,
    });
    expect(result.status).toBe(403);
    expect(result.state.settings?.programming?.runId).toBeUndefined();
  });
});

describe('live grant and revoke', () => {
  it('grants edit and run per participant and broadcasts the policy', () => {
    const granted = apply(room(), host, {
      action: 'programming.access.set',
      key: LEARNER,
      edit: true,
      run: true,
    });
    expect(granted.status).toBeUndefined();
    expect(granted.messages?.[0]).toMatchObject({
      type: 'room.settings',
      settings: {
        programmingAccess: { editors: [LEARNER], runners: [LEARNER] },
      },
    });
    expect(
      apply(granted.state, learner, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { edit: true, run: true, cursors: true } });
    expect(
      apply(granted.state, other, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { edit: false, run: false } });
    const runReceipt = apply(granted.state, learner, {
      action: 'programming.run',
      projectId: '00000000-0000-4000-8000-0000000000b1',
      runId: '00000000-0000-4000-8000-0000000000c1',
      startedAt: 1,
    });
    expect(runReceipt.status).toBeUndefined();

    const revoked = apply(granted.state, admin, {
      action: 'programming.access.set',
      key: LEARNER,
      edit: false,
    });
    expect(revoked.body).toMatchObject({ revoked: [LEARNER] });
    expect(
      apply(revoked.state, learner, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { edit: false, run: true } });
  });

  it('applies room-wide switches and take back control', () => {
    const open = apply(room(), host, {
      action: 'programming.access.set',
      everyoneEdit: true,
      everyoneRun: true,
      everyoneCursors: true,
    });
    expect(
      apply(open.state, other, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { edit: true, run: true, cursors: true } });
    const taken = apply(open.state, host, {
      action: 'programming.access.set',
      takeBack: true,
    });
    // Room admins keep edit; only non-admins are reported as revoked.
    expect(taken.body).toMatchObject({
      revoked: expect.arrayContaining([LEARNER, OTHER]),
    });
    expect((taken.body as { revoked: string[] }).revoked).not.toContain(ADMIN);
    expect(
      apply(taken.state, other, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { edit: false, run: false } });
  });

  it('refuses permission changes from a non-admin', () => {
    const result = apply(room(), learner, {
      action: 'programming.access.set',
      key: LEARNER,
      edit: true,
    });
    expect(result.status).toBe(403);
    expect(result.state.settings?.programmingAccess).toBeUndefined();
  });

  it('refuses unsigned callers', () => {
    const result = apply(
      room(),
      { ...host, scopes: [] },
      { action: 'programming.access.set', everyoneEdit: true }
    );
    expect(result.status).toBe(403);
  });
});

describe('raise-hand flow', () => {
  it('queues a request, and approval grants edit and clears it', () => {
    const raised = apply(room(), learner, {
      action: 'programming.access.request',
      raise: true,
      name: 'Learner',
    });
    expect(raised.messages?.[0]).toMatchObject({
      settings: {
        programmingAccess: { requests: [{ key: LEARNER, name: 'Learner' }] },
      },
    });
    expect(
      apply(raised.state, learner, { action: 'programming.read' }).body
    ).toMatchObject({ capabilities: { requested: true, edit: false } });
    const approved = apply(raised.state, host, {
      action: 'programming.access.set',
      request: { key: LEARNER, approve: true },
    });
    expect(approved.state.settings?.programmingAccess).toMatchObject({
      editors: [LEARNER],
      requests: [],
    });
  });

  it('denial drops the request without granting edit', () => {
    const raised = apply(room(), learner, {
      action: 'programming.access.request',
      raise: true,
    });
    const denied = apply(raised.state, host, {
      action: 'programming.access.set',
      request: { key: LEARNER, approve: false },
    });
    expect(denied.state.settings?.programmingAccess).toMatchObject({
      editors: [],
      requests: [],
    });
  });

  it('lets a participant lower their own hand, and not raise it as an editor', () => {
    const raised = apply(room(), learner, {
      action: 'programming.access.request',
      raise: true,
    });
    const lowered = apply(raised.state, learner, {
      action: 'programming.access.request',
      raise: false,
    });
    expect(lowered.state.settings?.programmingAccess?.requests).toEqual([]);
    expect(
      apply(room(), admin, {
        action: 'programming.access.request',
        raise: true,
      }).status
    ).toBe(409);
  });
});

describe('policy helpers', () => {
  it('bounds grants and keeps revision monotonic', () => {
    let policy = DEFAULT_PROGRAMMING_ACCESS;
    for (let index = 0; index < 64; index++) {
      const next = nextProgrammingAccess(
        policy,
        {
          action: 'programming.access.set',
          key: `person-${index}`,
          edit: true,
        },
        { key: HOST, admin: true, name: 'Host', now: 1 }
      );
      if ('error' in next) throw new Error(next.error);
      policy = next;
    }
    expect(policy.revision).toBe(64);
    expect(
      nextProgrammingAccess(
        policy,
        { action: 'programming.access.set', key: 'one-more', edit: true },
        { key: HOST, admin: true, name: 'Host', now: 1 }
      )
    ).toMatchObject({ status: 429 });
  });

  it('reports only non-admin editors that lost edit', () => {
    const before = { ...DEFAULT_PROGRAMMING_ACCESS, everyoneEdit: true };
    expect(
      revokedProgrammingEditors(before, DEFAULT_PROGRAMMING_ACCESS, [
        LEARNER,
        OTHER,
      ])
    ).toEqual([LEARNER, OTHER]);
    expect(
      programmingCapabilities(undefined, { key: LEARNER, admin: false })
    ).toEqual({
      admin: false,
      edit: false,
      run: false,
      cursors: false,
      requested: false,
    });
  });
});

describe('former co-hosts and throttling', () => {
  it('reports a co-host as revoked only once they lose admin and hold no grant', () => {
    const still = apply(room(), host, {
      action: 'programming.access.set',
      revokeSync: ADMIN,
    });
    expect(still.body).toMatchObject({ revoked: [] });
    const demoted = room();
    demoted.roomAdmins = [];
    demoted.presence[ADMIN] = createMeetPresence(token(ADMIN, 'speaker'), now);
    const result = apply(demoted, host, {
      action: 'programming.access.set',
      revokeSync: ADMIN,
    });
    expect(result.body).toMatchObject({ revoked: [ADMIN] });
    // Re-checking changes no policy and bumps no revision.
    expect(result.state.settings?.programmingAccess).toBeUndefined();
    expect(
      apply(demoted, learner, {
        action: 'programming.access.set',
        revokeSync: ADMIN,
      }).status
    ).toBe(403);
  });

  it('does not report a co-host who left the room as revoked', () => {
    const left = room();
    left.roomAdmins = [];
    delete left.presence[ADMIN];
    const result = apply(left, host, {
      action: 'programming.access.set',
      revokeSync: ADMIN,
    });
    expect(result.status).toBeUndefined();
    expect(result.body).toMatchObject({ revoked: [] });
  });

  it('limits raised hands per actor', () => {
    const throttled = token('00000000-0000-4000-8000-0000000000a9', 'speaker', {
      roomId: 'throttle-room',
    });
    const state = room();
    state.presence[throttled.userId] = createMeetPresence(throttled, now);
    const statuses = Array.from({ length: 11 }, (_, index) =>
      apply(state, throttled, {
        action: 'programming.access.request',
        raise: index % 2 === 0,
      })
    ).map((result) => result.status ?? 200);
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
