import { useEffect, useMemo, useState } from 'react';
import { watchMediaResume } from '../lib/media-resume';
import {
  createReceiveRecovery,
  RECEIVE_RETRY_CAP,
  type ReceiveStatus,
} from '../lib/receive-recovery';

/** Backoff-driven subscriber rebuilds plus the quiet status they expose. */
export function useReceiveRecovery(resetSubscriber: () => void) {
  const [receiveStatus, setReceiveStatus] = useState<ReceiveStatus>('ok');
  const receiveRecovery = useMemo(
    () =>
      createReceiveRecovery({
        rebuild: () => {
          console.warn('Meet receiving media stalled; rebuilding subscriber');
          resetSubscriber();
        },
        onStatus: setReceiveStatus,
      }),
    [resetSubscriber]
  );
  useEffect(() => {
    const retryExhausted = () => {
      if (receiveRecovery.attempts() < RECEIVE_RETRY_CAP) return;
      receiveRecovery.retryNow();
      resetSubscriber();
    };
    const stopWatching = watchMediaResume(document, retryExhausted);
    window.addEventListener('online', receiveRecovery.retryNow);
    return () => {
      stopWatching();
      window.removeEventListener('online', receiveRecovery.retryNow);
    };
  }, [receiveRecovery, resetSubscriber]);
  return { receiveRecovery, receiveStatus };
}
