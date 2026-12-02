'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createLiveSession,
  InternalApiError,
  LiveBlockedError,
  type LiveCreditSource,
  type LiveMode,
} from '@tuturuuu/internal-api';
import { useCallback } from 'react';
import { LiveClientError } from '@/lib/live/errors';

export type LiveInitializationErrorCode =
  | 'LIVE_BLOCKED'
  | 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED'
  | 'INSUFFICIENT_CREDITS'
  | 'AUTHORIZATION_EXPIRED'
  | 'CONNECTION_FAILED'
  | 'MICROPHONE_DENIED'
  | 'MICROPHONE_UNAVAILABLE'
  | 'NOT_CONFIGURED'
  | 'UNKNOWN';

export function classifyLiveInitializationError(
  error: unknown
): LiveInitializationErrorCode {
  if (error instanceof LiveClientError) {
    return 'CONNECTION_FAILED';
  }

  if (error instanceof LiveBlockedError) return 'LIVE_BLOCKED';

  if (error instanceof InternalApiError) {
    if (error.code === 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED') {
      return 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED';
    }
    if (error.code === 'INSUFFICIENT_CREDITS' || error.status === 402) {
      return 'INSUFFICIENT_CREDITS';
    }
    if (error.code === 'LIVE_NOT_CONFIGURED') {
      return 'NOT_CONFIGURED';
    }
  }

  if (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  ) {
    return 'MICROPHONE_DENIED';
  }

  if (
    error instanceof DOMException &&
    (error.name === 'NotFoundError' ||
      error.name === 'NotReadableError' ||
      error.name === 'AbortError')
  ) {
    return 'MICROPHONE_UNAVAILABLE';
  }

  if (error instanceof Error) {
    if (error.message === 'LIVE_AUTHORIZATION_EXPIRED') {
      return 'AUTHORIZATION_EXPIRED';
    }
    if (/live|websocket|connection/i.test(error.message)) {
      return 'CONNECTION_FAILED';
    }
  }

  return 'UNKNOWN';
}

export function useEphemeralToken({
  mode = 'flash',
  creditSource,
  creditWsId,
  wsId,
}: {
  mode?: LiveMode;
  creditSource: LiveCreditSource;
  creditWsId?: string;
  wsId: string;
}) {
  const queryClient = useQueryClient();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const queryKey = [
    'ephemeral-token',
    mode,
    wsId,
    creditSource,
    creditWsId ?? null,
    timezone,
  ] as const;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () =>
      createLiveSession({
        mode,
        creditSource,
        creditWsId,
        wsId,
        timezone,
        ...(process.env.NODE_ENV !== 'production'
          ? { transport: 'qa-relay-v1' as const }
          : {}),
      }),
    enabled: Boolean(wsId && (creditSource === 'personal' || creditWsId)),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    // Recovery must reuse the active authorization instead of replacing the UI.
    refetchOnReconnect: false,
  });

  const refreshToken = useCallback(async () => {
    queryClient.removeQueries({ queryKey });
    return refetch();
  }, [queryClient, queryKey, refetch]);

  return {
    /** A stable server refusal, shown with the same UI as the pre-check. */
    blocked: error instanceof LiveBlockedError ? error.eligibility : null,
    error: error as Error | null,
    errorCode: classifyLiveInitializationError(error),
    expiresAt: data?.expiresAt ?? null,
    isLoading,
    liveSessionId: data?.liveSessionId ?? null,
    model: data?.model ?? null,
    refreshToken,
    relayBaseUrl: data?.relayBaseUrl,
    reservedCredits: data?.reservedCredits ?? 0,
    scopeKey: data?.scopeKey ?? null,
    token: data?.token ?? null,
  };
}
