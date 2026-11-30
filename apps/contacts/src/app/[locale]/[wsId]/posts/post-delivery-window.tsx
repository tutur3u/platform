'use client';

import { useMutationState } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

export function postDeliveryMutationKey(wsId: string) {
  return ['post-delivery', wsId];
}

export function PostDeliveryWindow({ wsId }: { wsId: string }) {
  const deliveries = useMutationState({
    filters: {
      mutationKey: postDeliveryMutationKey(wsId),
      status: 'success',
      exact: true,
    },
    select: (mutation) => mutation.state.data,
  });

  let reset: { at: number; scope: 'workspace_minute' | 'user_minute' } | null =
    null;
  for (const data of deliveries) {
    if (
      typeof data === 'object' &&
      data !== null &&
      'resetsAt' in data &&
      typeof data.resetsAt === 'number' &&
      'rateWindow' in data &&
      (data.rateWindow === 'workspace_minute' ||
        data.rateWindow === 'user_minute') &&
      (!reset || data.resetsAt > reset.at)
    ) {
      reset = { at: data.resetsAt, scope: data.rateWindow };
    }
  }

  return reset ? (
    <DeliveryCountdown key={reset.at} resetAt={reset.at} scope={reset.scope} />
  ) : null;
}

function DeliveryCountdown({
  resetAt,
  scope,
}: {
  resetAt: number;
  scope: 'workspace_minute' | 'user_minute';
}) {
  const t = useTranslations('post-email-data-table');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (resetAt <= Date.now()) return;
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= resetAt) window.clearInterval(interval);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [resetAt]);

  const seconds = Math.ceil((resetAt - now) / 1000);
  if (seconds <= 0) return null;

  return (
    <p className="text-muted-foreground text-sm">
      {t(
        scope === 'workspace_minute'
          ? 'force_send_queued_workspace'
          : 'force_send_queued_sender',
        { seconds }
      )}
    </p>
  );
}
