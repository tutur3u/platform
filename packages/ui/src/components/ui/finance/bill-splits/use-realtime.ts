'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createSurfaceRealtimeClient } from '@tuturuuu/internal-api/surface-realtime';
import { useEffect, useState } from 'react';

function mayRead(error: unknown) {
  return !(
    error instanceof Error &&
    'status' in error &&
    (error.status === 401 || error.status === 403)
  );
}

export function billSplitFallback(realtime: boolean) {
  const allowed = (query: { state: { error: unknown } }) =>
    mayRead(query.state.error);
  return {
    retry: (failures: number, error: unknown) => failures < 3 && mayRead(error),
    refetchInterval: (query: { state: { error: unknown } }) =>
      !realtime && allowed(query) ? 15_000 : (false as const),
    refetchOnWindowFocus: allowed,
    refetchOnReconnect: allowed,
  };
}

export function useBillSplitRealtime(
  wsId: string,
  splitId: string | undefined,
  enabled: boolean
) {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<{
    topic: string;
    status: string;
  }>();
  const topic = splitId ? `finance-bill-split:${wsId}:${splitId}` : undefined;

  useEffect(() => {
    if (!enabled || !topic) return;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const client = createSurfaceRealtimeClient();
    const channel = client.channel(topic, { config: { private: true } });
    function invalidate() {
      if (refresh !== undefined) return;
      refresh = setTimeout(() => {
        refresh = undefined;
        if (active)
          void queryClient.invalidateQueries({
            queryKey: ['bill-splits', wsId, splitId],
          });
      }, 250);
    }
    channel
      .on('broadcast', { event: 'activity' }, invalidate)
      .subscribe((status) => {
        if (!active) return;
        setConnection({ topic, status });
        if (status === 'SUBSCRIBED') invalidate();
      });

    return () => {
      active = false;
      setConnection(undefined);
      if (refresh !== undefined) clearTimeout(refresh);
      void client.removeChannel(channel);
    };
  }, [enabled, queryClient, splitId, topic, wsId]);

  return enabled && connection?.topic === topic
    ? connection?.status
    : undefined;
}
