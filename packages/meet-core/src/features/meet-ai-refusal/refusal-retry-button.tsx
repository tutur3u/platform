'use client';

import { RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

/**
 * Retry for a failed Meet AI request. A rate-limited refusal counts down
 * before the button unlocks, so a retry does not hit the same limit.
 */
export function RefusalRetryButton({
  cooldownSeconds = 0,
  retrying = false,
  onRetry,
}: {
  cooldownSeconds?: number;
  retrying?: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('meet.ai_refusal');
  const [remaining, setRemaining] = useState(Math.ceil(cooldownSeconds));
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setRemaining((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining]);
  const waiting = remaining > 0;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={retrying || waiting}
      onClick={onRetry}
    >
      <RefreshCw
        aria-hidden
        className={retrying ? 'size-4 motion-safe:animate-spin' : 'size-4'}
      />
      {waiting ? t('retry_in', { seconds: remaining }) : t('retry')}
    </Button>
  );
}
