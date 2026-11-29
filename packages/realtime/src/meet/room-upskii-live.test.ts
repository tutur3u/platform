import { describe, expect, it } from 'vitest';
import { MEET_CLASS_COHOST_SCOPE } from './class-timer';
import { MEET_REALTIME_SCOPES, receivesMeetToolFrame } from './permissions';
import {
  meetRealtimeTokenPayloadSchema,
  type MeetRealtimeTokenPayload,
} from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import { endMeetRoom } from './room-ending';
import type { RoomServiceState } from './room-service';
import {
  applyRoomUpskiiNative,
  createUpskiiNativeAdmission,
} from './room-upskii-native';
import { applyUpskiiPresentation } from './room-upskii-presentation';

const now = Date.parse('2026-11-29T08:00:00Z');
const date = new Date(now).toISOString();
const meetingId = crypto.randomUUID();
const wsId = crypto.randomUUID();
const presentationKey = crypto.randomUUID();
function token(role: 'host' | 'speaker', scopes: string[] = [], guest = false) {
  return meetRealtimeTokenPayloadSchema.parse({
    role,
    ...(guest ? { guest: true } : {}),
    scopes: ['meet:server', ...scopes],
    userId: crypto.randomUUID(),
    accountId: crypto.randomUUID(),
    roomId: 'live',
    meetingId,
    wsId,
    exp: 2_000_000_000,
  });
}
const host = token('host');
const cohost = token('speaker', [MEET_CLASS_COHOST_SCOPE]);
const participantManager = token('speaker', [
  MEET_REALTIME_SCOPES.participantsManage,
]);
const learner = token('speaker');
const guest = token('speaker', [], true);
const peers = [host, cohost, participantManager, learner, guest];
const open = new Set(peers.map(({ userId }) => userId));
const room: RoomServiceState = {
  ...createMeetRoomSnapshot(),
  presence: Object.fromEntries(
    peers.map((peer) => [peer.userId, createMeetPresence(peer, date)])
  ),
  upskiiPresentation: {
    item: {
      kind: 'assessment',
      id: 'quiz',
      title: 'Quiz',
      url: 'https://app.upskii.com',
    },
    presenterId: host.userId,
    startedAt: date,
    instanceId: presentationKey,
    revision: 1,
  },
};
const policy = {
  revision: 'r1',
  questionCount: 2,
  allowGuests: false,
  maxDurationSeconds: 60,
};
const launch = {
  action: 'upskii.native.live',
  presentationKey,
  operation: {
    action: 'live_launch',
    mode: 'host-paced',
    durationSeconds: 120,
    leaderboard: false,
  },
  policy,
};
const startAt = now + 3000;
const deadlineAt = startAt + 60_000;
const control = (operation: unknown) => ({
  action: 'upskii.native.live',
  presentationKey,
  operation,
});
const context = (operation: string, extra?: object) => ({
  action: 'upskii.native.context',
  presentationKey,
  operation,
  live: true,
  ...extra,
});
function apply(
  state: RoomServiceState,
  actor: MeetRealtimeTokenPayload,
  input: unknown,
  time = now,
  connected = open,
  enabled = true
) {
  return applyRoomUpskiiNative(
    state,
    actor,
    input,
    connected,
    createUpskiiNativeAdmission(),
    time,
    enabled
  )!;
}
const started = () => apply(room, host, launch).state;

describe('Upskii live room lifecycle', () => {
  it('requires a current admitted host or co-host service identity and an enabled Worker', () => {
    for (const refused of [
      learner,
      participantManager,
      guest,
      { ...host, scopes: [] },
    ]) {
      expect(apply(room, refused, launch).status).toBe(403);
    }
    expect(apply(room, host, launch, now, open, false).status).toBe(403);
    expect(
      apply(room, cohost, launch, now, new Set([host.userId])).status
    ).toBe(403);
    expect(
      apply(room, cohost, launch, now, new Set([cohost.userId])).status
    ).toBe(403);
    expect(apply(room, cohost, launch).state.upskiiLive).toBeDefined();
    expect(apply(started(), host, launch).status).toBe(409);
  });

  it('broadcasts a single room clock and advances one question at a time', () => {
    const launchResult = apply(room, host, launch);
    const state = launchResult.state;
    expect(launchResult.messages?.[0]).toMatchObject({
      type: 'upskii.presentation',
      serverNow: now,
      live: { startAt, deadlineAt, questionIndex: 0, closed: false },
    });
    expect(apply(state, learner, context('start'), startAt - 1).status).toBe(
      409
    );
    expect(
      apply(state, learner, context('start'), startAt).status
    ).toBeUndefined();
    expect(apply(state, learner, context('submit'), startAt).status).toBe(409);
    const advance = control({ action: 'live_advance', questionIndex: 0 });
    expect(apply(state, host, advance, startAt - 1).status).toBe(409);
    expect(apply(state, learner, advance, startAt).status).toBe(403);
    expect(
      apply(
        state,
        host,
        control({ action: 'live_advance', questionIndex: 1 }),
        startAt
      ).status
    ).toBe(409);
    const final = apply(state, host, advance, startAt);
    expect(final.body).toMatchObject({ questionIndex: 1, startAt, deadlineAt });
    expect(apply(final.state, host, advance, startAt).status).toBe(409);
    expect(
      apply(final.state, learner, context('submit'), startAt).status
    ).toBeUndefined();
  });

  it('enforces the self-paced deadline on admission, with no state write for expiry reads', () => {
    const state = apply(room, host, {
      ...launch,
      operation: { ...launch.operation, mode: 'self-paced' },
    }).state;
    expect(
      apply(
        state,
        host,
        control({ action: 'live_advance', questionIndex: 0 }),
        startAt
      ).status
    ).toBe(409);
    expect(
      apply(state, learner, context('submit'), deadlineAt - 1).status
    ).toBeUndefined();
    expect(apply(state, learner, context('submit'), deadlineAt).status).toBe(
      409
    );
    expect(apply(state, learner, context('start'), deadlineAt).status).toBe(
      409
    );
    const read = apply(state, learner, context('state'), deadlineAt);
    expect(read.state).toBe(state);
    expect(read.body).toMatchObject({
      live: { closed: true, revealed: false },
    });
    expect(
      apply(state, host, control({ action: 'live_reveal' }), deadlineAt).body
    ).toMatchObject({ revealed: true });
  });

  it('requires policy permission for an admitted, genuinely anonymous guest', () => {
    expect(apply(started(), guest, context('start'), startAt).status).toBe(403);
    const state = apply(room, host, {
      ...launch,
      policy: { ...policy, allowGuests: true },
    }).state;
    expect(
      apply(state, guest, context('start'), startAt).status
    ).toBeUndefined();
    expect(apply(state, guest, context('join'), startAt).status).toBe(403);
    expect(
      apply(state, guest, context('start'), startAt, new Set([host.userId]))
        .status
    ).toBe(403);
    expect(
      apply(state, { ...learner, guest: true }, context('start'), startAt)
        .status
    ).toBe(403);
  });

  it('deduplicates canonical receipt status and sends managers only aggregate counts', () => {
    const state = started();
    const first = apply(
      state,
      learner,
      context('recheck', { receipt: 'started' }),
      startAt
    );
    const submit = context('recheck', { receipt: 'submitted' });
    const result = apply(first.state, learner, submit, startAt);
    expect(result.messages).toEqual([
      {
        type: 'upskii.live.progress',
        presentationKey,
        progress: { started: 1, submitted: 1 },
      },
    ]);
    const frame = result.messages![0]!;
    for (const refused of [learner, guest, participantManager]) {
      expect(receivesMeetToolFrame(state, refused, frame)).toBe(false);
    }
    expect(receivesMeetToolFrame(state, host, frame)).toBe(true);
    expect(receivesMeetToolFrame(state, cohost, frame)).toBe(true);
    const retry = apply(result.state, learner, submit, startAt);
    expect(retry.state).toBe(result.state);
    expect(retry.messages).toBeUndefined();
    expect(
      apply(
        result.state,
        learner,
        context('recheck', { receipt: 'started' }),
        startAt
      ).state
    ).toBe(result.state);
    expect(
      apply(
        state,
        learner,
        context('recheck', { receipt: 'started', answers: [] }),
        startAt
      )
    ).toBeNull();
  });

  it('keeps the stop fence across reload, refuses old presentations and removes state at room end', () => {
    const state = started();
    expect(
      apply(state, host, control({ action: 'live_reveal' }), startAt).status
    ).toBe(409);
    const close = control({ action: 'live_close' });
    const stopped = apply(state, host, close, startAt).state;
    const restored = JSON.parse(JSON.stringify(stopped)) as RoomServiceState;
    expect(apply(restored, host, close, startAt).state).toBe(restored);
    expect(apply(restored, learner, context('start'), startAt).status).toBe(
      409
    );
    expect(apply(restored, learner, context('submit'), startAt).status).toBe(
      409
    );
    expect(
      apply(
        restored,
        learner,
        { ...context('start'), live: undefined },
        startAt
      ).status
    ).toBe(409);
    const cleared = applyUpskiiPresentation(restored, {
      token: host,
      now: date,
      message: { type: 'upskii.present.clear' },
    })!;
    expect(
      apply(cleared.state, learner, context('state'), startAt).status
    ).toBe(409);
    const ended = endMeetRoom(restored, date);
    expect(ended.upskiiLive).toBeUndefined();
    expect(
      apply(
        ended,
        learner,
        context('recheck', { receipt: 'submitted' }),
        startAt
      ).status
    ).toBe(403);
  });
});
