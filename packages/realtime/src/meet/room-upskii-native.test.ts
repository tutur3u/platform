import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import { startRoomBudget } from './room-budget';
import type { RoomServiceState } from './room-service';
import {
  applyRoomUpskiiNative,
  createUpskiiNativeAdmission,
} from './room-upskii-native';

const id = () => crypto.randomUUID();
const room = {
  roomId: 'native',
  wsId: id(),
  meetingId: id(),
  exp: 2_000_000_000,
};
const token = (role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    ...room,
    role,
    userId: id(),
    accountId: id(),
    scopes: ['meet:server'],
  });
const [host, student, other, lobby] = [
  token('host'),
  token('speaker'),
  token('speaker'),
  token('speaker'),
] as const;
const now = '2026-11-29T08:00:00Z';
const presentationKey = id();
const snapshot: RoomServiceState = {
  ...createMeetRoomSnapshot(),
  presence: Object.fromEntries(
    [host, student, other].map((peer) => [
      peer.userId,
      createMeetPresence(peer, now),
    ])
  ),
  upskiiPresentation: {
    item: {
      kind: 'assessment' as const,
      id: 'assessment-1',
      title: 'Practice',
      url: 'https://app.upskii.com',
    },
    presenterId: host.userId,
    startedAt: now,
    instanceId: presentationKey,
    revision: 1,
  },
};
const connected = new Set([
  host.userId,
  student.userId,
  other.userId,
  lobby.userId,
]);
const context = {
  action: 'upskii.native.context',
  presentationKey,
  operation: 'state',
};
const notify = { action: 'upskii.native.notify', presentationKey };
const run = (
  who: typeof host,
  input: unknown,
  state = snapshot,
  open = connected,
  admit = createUpskiiNativeAdmission(),
  time = Date.parse(now)
) => applyRoomUpskiiNative(state, who, input, open, admit, time);

describe('native Upskii room authorization', () => {
  it('derives the exact item and presenter for an admitted student', () => {
    expect(run(student, context)?.body).toEqual({
      itemId: 'assessment-1',
      kind: 'assessment',
      presenterAccountId: host.accountId,
      canReview: false,
    });
    expect(run(student, { ...context, classId: 'forged' })).toBeNull();
    expect(run(student, { ...context, presentationKey: id() })?.status).toBe(
      409
    );
  });

  it('denies a lobby user, browsers, ended rooms, disconnected people and non-host approval', () => {
    expect(run(lobby, context)?.status).toBe(403);
    expect(run({ ...student, scopes: [] }, context)?.status).toBe(403);
    expect(run(student, context, { ...snapshot, ended: true })?.status).toBe(
      403
    );
    expect(
      run(student, context, snapshot, new Set([host.userId]))?.status
    ).toBe(403);
    expect(
      run(student, context, snapshot, new Set([student.userId]))?.status
    ).toBe(403);
    expect(run(student, { ...context, operation: 'approve' })?.status).toBe(
      403
    );
    expect(run(host, { ...context, operation: 'approve' })?.body).toMatchObject(
      {
        canReview: true,
      }
    );
  });

  it('honors finite budgets and allows an event room without a budget expiry', () => {
    const time = Date.parse(now);
    const timed = startRoomBudget(snapshot, host, time);
    const event = startRoomBudget(
      { ...snapshot, eventRoom: { roomId: host.roomId, checkedUntil: time } },
      host,
      time
    );
    const expiresAt = timed.budget?.expiresAt;
    if (expiresAt === undefined)
      throw new Error('Expected a finite room budget');
    expect(
      run(student, context, timed, connected, undefined, expiresAt)?.status
    ).toBe(403);
    expect(event.budget?.expiresAt).toBeUndefined();
    expect(
      run(student, context, event, connected, undefined, expiresAt)?.body
    ).toMatchObject({
      itemId: 'assessment-1',
    });
  });

  it('notifies the host about a request and only the selected learner about approval', () => {
    const message = (reason: string) => ({
      type: 'upskii.native.changed',
      reason,
    });
    expect(run(student, notify)?.directMessages).toEqual([
      { userId: host.userId, message: message('join_requested') },
    ]);
    const approval = { ...notify, approvedAccountId: student.accountId };
    expect(run(student, approval)?.status).toBe(403);
    expect(run(host, approval)?.directMessages).toEqual([
      { userId: host.userId, message: message('updated') },
      { userId: student.userId, message: message('join_approved') },
    ]);
    expect(
      run(host, { ...approval, presentationKey: id() })?.directMessages
    ).toBeUndefined();
  });

  it('sends one join request notice per account in a rolling minute', () => {
    const admit = createUpskiiNativeAdmission();
    const start = Date.parse(now);
    const request = (who: typeof student, elapsed: number) =>
      run(who, notify, snapshot, connected, admit, start + elapsed);
    const hostNotice = [
      {
        userId: host.userId,
        message: { type: 'upskii.native.changed', reason: 'join_requested' },
      },
    ];
    expect(request(student, 0)?.directMessages).toEqual(hostNotice);
    for (const elapsed of [0, 1, 500, 1_000, 59_999]) {
      expect(request(student, elapsed)?.directMessages).toBeUndefined();
    }
    expect(request(other, 59_999)?.directMessages).toEqual(hostNotice);
    expect(request(student, 60_000)?.directMessages).toEqual(hostNotice);
    expect(request(other, 60_000)?.directMessages).toBeUndefined();
    expect(request(student, 60_001)?.directMessages).toBeUndefined();
  });

  it('limits reads without advancing the snapshot and lets rechecks bypass dispatch quotas', () => {
    const admit = createUpskiiNativeAdmission();
    for (let i = 0; i < 24; i++) {
      const result = run(student, context, snapshot, connected, admit);
      expect(result?.status).toBeUndefined();
      expect(result?.state).toBe(snapshot);
    }
    expect(run(student, context, snapshot, connected, admit)?.status).toBe(429);
    const recheck = { ...context, operation: 'recheck' };
    expect(run(student, recheck, snapshot, connected, admit)?.state).toBe(
      snapshot
    );
    expect(
      run(student, recheck, { ...snapshot, ended: true }, connected, admit)
        ?.status
    ).toBe(403);
  });

  it('admits more than 256 distinct learners and reserves approval and submit capacity', () => {
    const learners = Array.from({ length: 300 }, () => token('speaker'));
    const presence = { ...snapshot.presence };
    const open = new Set(connected);
    for (const learner of learners) {
      open.add(learner.userId);
      presence[learner.userId] = createMeetPresence(learner, now);
    }
    let state = { ...snapshot, presence };
    const admit = createUpskiiNativeAdmission();
    for (const learner of learners) {
      expect(run(learner, context, state, open, admit)?.state).toBe(state);
      const result = run(
        learner,
        { ...context, operation: 'start' },
        state,
        open,
        admit
      )!;
      expect(result.status).toBeUndefined();
      state = result.state;
    }
    state = {
      ...state,
      upskiiNativeMutationBudget: {
        start: { resetAt: Date.parse(now) + 60_000, count: 10_000 },
      },
    };
    expect(
      run(student, { ...context, operation: 'start' }, state, open)?.status
    ).toBe(429);
    expect(
      run(student, { ...context, operation: 'submit' }, state, open)?.status
    ).toBeUndefined();
    expect(
      run(host, { ...context, operation: 'approve' }, state, open)?.status
    ).toBeUndefined();
    expect(Object.keys(state.upskiiNativeMutationBudget!)).toEqual(['start']);
  });
});
