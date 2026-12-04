'use client';

import { useEffect, useReducer } from 'react';
import { useRoomClockSkew } from '../context';

/**
 * Whether the room's analysis lease, an instant on the room's clock, is
 * still running here. It re-renders once when the lease ends, so a lease
 * left by a request that died stops showing as running on its own.
 */
export function useAnalysisRunning(until: number | undefined): boolean {
  const skew = useRoomClockSkew() ?? 0;
  const [, rerender] = useReducer((tick: number) => tick + 1, 0);
  const left = until === undefined ? 0 : until - (Date.now() + skew);
  const running = left > 0;
  useEffect(() => {
    if (!running || until === undefined) return;
    const timer = setTimeout(
      rerender,
      Math.max(0, until - (Date.now() + skew)) + 50
    );
    return () => clearTimeout(timer);
  }, [running, until, skew]);
  return running;
}

/** What the Analyze action offers: a first run, a rerun, or nothing new. */
export type AnalysisActionState = 'first' | 'stale' | 'current';

export function analysisActionState(
  hasAnalysis: boolean,
  current: boolean
): AnalysisActionState {
  if (!hasAnalysis) return 'first';
  return current ? 'current' : 'stale';
}
