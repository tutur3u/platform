'use client';

import { useEffect, useState } from 'react';

const TICK_MS = 60_000;

/**
 * The time relative labels and day groups read. It starts from the server's
 * clock so hydration renders the same text, then advances every minute and
 * whenever the tab becomes visible again.
 */
export function useListClock(serverNow: number) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    const timer = window.setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  return now;
}
