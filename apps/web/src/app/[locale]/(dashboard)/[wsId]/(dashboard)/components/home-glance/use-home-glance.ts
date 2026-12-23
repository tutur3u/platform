'use client';

import { useQuery } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { useEffect, useState } from 'react';
import { loadArtifactRows } from '../mira-artifact-data';

const MINUTE_MS = 60_000;

/** The time, renewed at the start of every minute. */
export function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const wait = () => {
      timer = window.setTimeout(
        () => {
          setNow(new Date());
          wait();
        },
        MINUTE_MS - (Date.now() % MINUTE_MS)
      );
    };
    wait();
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}

const isRefusal = (error: unknown) =>
  error instanceof InternalApiError &&
  error.status >= 400 &&
  error.status < 500;

/** Shares its rows with Mira's panels, so a change in one shows in the other. */
export function useHomeGlanceRows(kind: 'calendar' | 'tasks', wsId: string) {
  const query = useQuery({
    queryKey: ['mira-artifact', wsId, kind],
    queryFn: () => loadArtifactRows(kind, wsId),
    staleTime: MINUTE_MS,
    // The desktop app stays open all day.
    refetchInterval: 5 * MINUTE_MS,
    retry: (failures, error) => failures < 2 && !isRefusal(error),
  });
  const { error } = query;
  return {
    ...query,
    denied: error instanceof InternalApiError && error.status === 403,
  };
}
