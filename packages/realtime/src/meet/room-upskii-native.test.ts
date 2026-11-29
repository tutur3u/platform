import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import type { RoomServiceState } from './room-service';
import { applyRoomUpskiiNative } from './room-upskii-native';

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
  review: false,
};
const notify = { action: 'upskii.native.notify', presentationKey };
const run = (
  who: typeof host,
  input: unknown,
  state = snapshot,
  open = connected
) => applyRoomUpskiiNative(state, who, input, open, Date.parse(now));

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
    expect(run(student, { ...context, review: true })?.status).toBe(403);
    expect(run(host, { ...context, review: true })?.body).toMatchObject({
      canReview: true,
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

  it('limits a connected actor across requests using persisted counters', () => {
    let state = snapshot;
    for (let i = 0; i < 24; i++) {
      const result = run(student, context, state);
      expect(result?.status).toBeUndefined();
      if (result) state = result.state;
    }
    expect(run(student, context, state)?.status).toBe(429);
  });
});
