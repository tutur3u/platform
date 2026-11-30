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
  cooldownDeadline,
  retrying = false,
  onRetry,
}: {
  cooldownSeconds?: number;
  cooldownDeadline?: number;
  retrying?: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('meet.ai_refusal');
  const [defaultDeadline] = useState(
    () => Date.now() + Math.ceil(cooldownSeconds) * 1000
  );
  const [now, setNow] = useState(Date.now);
  const deadline = cooldownDeadline ?? defaultDeadline;
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const waiting = remaining > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);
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
