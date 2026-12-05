'use client';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

const NOTICE_ID = 'meet-update-available';

/**
 * Lets a participant choose when to reload after a preload failure. CSS
 * failures can be cancelled while the module loads. A failed JS import must
 * still reject so the existing chunk retry and error boundaries can recover.
 */
export function installStaleChunkNotice(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  notify: () => void
): () => void {
  let notified = false;
  const onPreloadError = (event: Event) => {
    if (
      'payload' in event &&
      event.payload instanceof Error &&
      event.payload.message.startsWith('Unable to preload CSS')
    ) {
      event.preventDefault();
    }
    if (notified) return;
    notified = true;
    notify();
  };
  target.addEventListener('vite:preloadError', onPreloadError);
  return () => target.removeEventListener('vite:preloadError', onPreloadError);
}

/** Installs the stale-chunk notice for as long as `inCall` holds. */
export function useStaleChunkNotice(inCall: boolean) {
  const t = useTranslations('meet.call');
  useEffect(() => {
    if (!inCall || typeof window === 'undefined') return;
    return installStaleChunkNotice(window, () =>
      toast(t('update_available'), {
        id: NOTICE_ID,
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: t('update_reload'),
          onClick: () => window.location.reload(),
        },
      })
    );
  }, [inCall, t]);
}
