'use client';

import { useCallback, useEffect, useReducer, useState } from 'react';
import {
  initialSlidesTimerState,
  type SlidesTimerState,
  slidesTimerElapsedMs,
  slidesTimerReducer,
} from './presenter-timer-state';

export interface SlidesPresenterTimerController {
  state: SlidesTimerState;
  elapsedMs: number;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
}

/**
 * Local timer state for callers that do not persist or sync it. Callers that
 * share the timer drive `SlidesPresenterTimer` with their own state instead.
 */
export function useSlidesPresenterTimer(
  initialState: SlidesTimerState = initialSlidesTimerState
): SlidesPresenterTimerController {
  const [state, dispatch] = useReducer(slidesTimerReducer, initialState);
  const [now, setNow] = useState(() => Date.now());

  // Ticks only the visible clock while running; no data is fetched here.
  useEffect(() => {
    if (state.kind !== 'running') return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [state.kind]);

  const start = useCallback(
    () => dispatch({ type: 'start', at: Date.now() }),
    []
  );
  const pause = useCallback(
    () => dispatch({ type: 'pause', at: Date.now() }),
    []
  );
  const resume = useCallback(
    () => dispatch({ type: 'resume', at: Date.now() }),
    []
  );
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);

  return {
    state,
    elapsedMs: slidesTimerElapsedMs(state, now),
    start,
    pause,
    resume,
    reset,
  };
}
