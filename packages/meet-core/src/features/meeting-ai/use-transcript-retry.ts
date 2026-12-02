import { MEET_AUDIO_BATCH_INTERVAL_MS } from '@tuturuuu/ai/meetings/audio-contract';
import { useEffect, useRef, useState } from 'react';

export function useTranscriptRetry(
  admitted: () => boolean,
  refetch: () => Promise<unknown>
) {
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const nextAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [retryBlocked, setRetryBlocked] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  async function retryTranscription() {
    if (
      !mounted.current ||
      inFlight.current ||
      Date.now() < nextAt.current ||
      !admitted()
    )
      return;
    inFlight.current = true;
    nextAt.current = Date.now() + MEET_AUDIO_BATCH_INTERVAL_MS;
    setRetryBlocked(true);
    try {
      // Refresh through the existing authenticated query. The normal batch
      // timer owns upload cadence, including when this action is used.
      await refetch();
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        clearTimeout(timer.current);
        timer.current = setTimeout(
          () => setRetryBlocked(false),
          Math.max(0, nextAt.current - Date.now())
        );
      }
    }
  }
  return { retryBlocked, retryTranscription };
}
