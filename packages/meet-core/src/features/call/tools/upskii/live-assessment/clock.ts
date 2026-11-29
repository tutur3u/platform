import { useEffect, useState } from 'react';
import type { UpskiiRoomSnapshot } from '../upskii-store';

type LiveClock = NonNullable<UpskiiRoomSnapshot['live']>;

export function liveAssessmentTiming(clock: LiveClock, monotonicNow: number) {
  const { run, serverNow, receivedAt } = clock;
  const now = serverNow + Math.max(0, monotonicNow - receivedAt);
  if (run.closed || now >= run.deadlineAt)
    return { phase: 'closed', seconds: 0 } as const;
  if (now < run.startAt)
    return {
      phase: 'waiting',
      seconds: Math.ceil((run.startAt - now) / 1000),
    } as const;
  return {
    phase: 'open',
    seconds: Math.ceil((run.deadlineAt - now) / 1000),
  } as const;
}

export function useLiveAssessmentTiming(clock: LiveClock) {
  const [, tick] = useState(0);
  const timing = liveAssessmentTiming(clock, performance.now());
  useEffect(() => {
    if (timing.phase === 'closed') return;
    const { run, serverNow, receivedAt } = clock;
    const now = serverNow + Math.max(0, performance.now() - receivedAt);
    const boundary = timing.phase === 'waiting' ? run.startAt : run.deadlineAt;
    const remaining = boundary - now;
    const timeout = window.setTimeout(
      () => tick((value) => value + 1),
      Math.max(0, remaining - (timing.seconds - 1) * 1000)
    );
    return () => window.clearTimeout(timeout);
  }, [clock, timing.phase, timing.seconds]);
  return timing;
}
