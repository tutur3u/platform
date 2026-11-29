import { z } from 'zod';
import { MEET_CLASS_COHOST_SCOPE } from './class-timer';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import { upskiiPresentationEvent } from './room-upskii-presentation';
import {
  upskiiLiveControl,
  upskiiLivePolicy,
  type UpskiiLiveProgress,
  type UpskiiLiveProgressMessage,
  type UpskiiLiveReceipt,
  type UpskiiLiveView,
} from './upskii-live-schema';

type LiveRun = UpskiiLiveView & {
  revision: string;
  progress: UpskiiLiveProgress;
  receipts: Record<string, UpskiiLiveReceipt>;
};

declare module './room' {
  interface MeetRoomSnapshot {
    upskiiLive?: LiveRun;
  }
}

export function canManageUpskiiLive(
  token: Pick<MeetRealtimeTokenPayload, 'role' | 'scopes'>
) {
  return (
    token.role === 'host' || token.scopes.includes(MEET_CLASS_COHOST_SCOPE)
  );
}

export function upskiiLiveView(run: LiveRun, now: number): UpskiiLiveView {
  return {
    mode: run.mode,
    startAt: run.startAt,
    deadlineAt: run.deadlineAt,
    questionIndex: run.questionIndex,
    questionCount: run.questionCount,
    allowGuests: run.allowGuests,
    leaderboard: run.leaderboard,
    closed: run.closed || now >= run.deadlineAt,
    revealed: run.revealed,
  };
}

export function upskiiLiveProgressEvent(
  presentationKey: string,
  run: LiveRun
): UpskiiLiveProgressMessage {
  return {
    type: 'upskii.live.progress',
    presentationKey,
    progress: run.progress,
  };
}

export const upskiiLiveRoomCommand = z.strictObject({
  action: z.literal('upskii.native.live'),
  presentationKey: z.string().min(1).max(192),
  operation: upskiiLiveControl,
  policy: upskiiLivePolicy.optional(),
});

const maxReceipts = 10_000;
const startDelayMs = 3000;

export function recordUpskiiLiveReceipt(
  state: RoomServiceState,
  presentationKey: string,
  account: string,
  receipt: UpskiiLiveReceipt,
  now: number
): Pick<RoomServiceResult, 'state' | 'messages'> {
  const run = state.upskiiLive;
  if (
    !run ||
    now < run.startAt ||
    (receipt === 'started' && upskiiLiveView(run, now).closed)
  )
    return { state };
  const key = `actor:${account}`;
  const previous = run.receipts[key];
  if (
    previous === receipt ||
    previous === 'submitted' ||
    (!previous && run.progress.started >= maxReceipts)
  )
    return { state };
  const next = {
    ...run,
    receipts: { ...run.receipts, [key]: receipt },
    progress: {
      started: run.progress.started + (previous ? 0 : 1),
      submitted: run.progress.submitted + (receipt === 'submitted' ? 1 : 0),
    },
  };
  return {
    state: { ...state, upskiiLive: next },
    messages: [upskiiLiveProgressEvent(presentationKey, next)],
  };
}

/** Called only after the native service has verified the live room actor and presenter. */
export function controlUpskiiLive(
  state: RoomServiceState,
  input: z.infer<typeof upskiiLiveRoomCommand>,
  now: number
): RoomServiceResult {
  const { operation, policy, presentationKey } = input;
  const run = state.upskiiLive;
  const conflict = {
    state,
    body: { error: 'Live assessment changed' },
    status: 409,
  };
  let next: LiveRun;
  if (operation.action === 'live_launch') {
    if (run || !policy) return conflict;
    const startAt = now + startDelayMs;
    const deadlineAt = Math.min(
      state.budget?.expiresAt ?? Infinity,
      startAt +
        Math.min(operation.durationSeconds, policy.maxDurationSeconds) * 1000
    );
    if (deadlineAt - startAt < 30_000) return conflict;
    next = {
      revision: policy.revision,
      questionCount: policy.questionCount,
      allowGuests: policy.allowGuests,
      mode: operation.mode,
      leaderboard: operation.leaderboard,
      startAt,
      deadlineAt,
      questionIndex: 0,
      closed: false,
      revealed: false,
      progress: { started: 0, submitted: 0 },
      receipts: {},
    };
  } else {
    if (!run) return conflict;
    const { closed } = upskiiLiveView(run, now);
    switch (operation.action) {
      case 'live_advance':
        if (
          closed ||
          now < run.startAt ||
          run.mode !== 'host-paced' ||
          operation.questionIndex !== run.questionIndex ||
          run.questionIndex + 1 >= run.questionCount
        )
          return conflict;
        next = { ...run, questionIndex: run.questionIndex + 1 };
        break;
      case 'live_close':
        if (closed) return { state, body: upskiiLiveView(run, now) };
        next = { ...run, closed: true };
        break;
      case 'live_reveal':
        if (!closed) return conflict;
        if (run.revealed) return { state, body: upskiiLiveView(run, now) };
        next = { ...run, closed: true, revealed: true };
        break;
    }
  }
  const updated = { ...state, upskiiLive: next };
  return {
    state: updated,
    body: upskiiLiveView(next, now),
    messages: [
      upskiiPresentationEvent(updated, now),
      ...(run ? [] : [upskiiLiveProgressEvent(presentationKey, next)]),
    ],
  };
}

export function matchesUpskiiLive(
  state: MeetRoomSnapshot,
  live: boolean,
  operation: string,
  now: number
) {
  const run = state.upskiiLive;
  if (Boolean(run) !== live) return false;
  if (!run) return true;
  if (operation !== 'start' && operation !== 'submit') return true;
  return now >= run.startAt && !upskiiLiveView(run, now).closed;
}
