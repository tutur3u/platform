'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type ResolveCrossAppReturnUrlResponse,
  resolveCrossAppReturnUrlWithInternalApi,
} from '@tuturuuu/internal-api/auth';
import { useCallback, useMemo } from 'react';
import { z } from 'zod';
import { getReturnAppName } from './login-form-parts';
import { requiresAccountConfirmationForReturnApp } from './return-app-confirmation';
import {
  getSafeLocalReturnPath,
  getStaticReturnApp,
  MANAGED_TUTURUUU_RETURN_APP,
} from './return-url-helpers';
import type { ReturnUrlFailureKind } from './invalid-return-url-warning';
import type { LoginViewState } from './use-login-view';

const INVALID_RETURN_URL_MESSAGE = 'Invalid returnUrl';
type ReturnAppForConfirmation =
  | { targetApp: string; failureKind?: never }
  | { targetApp: null; failureKind: ReturnUrlFailureKind };

const registeredOriginFallbackSchema = z.object({
  appName: z.string().min(1),
  origin: z.string().refine((origin) => {
    try {
      const url = new URL(origin);
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.origin === origin
      );
    } catch {
      return false;
    }
  }),
});

/**
 * Only the server's explicit refusal means the link itself is bad. A timeout,
 * a 5xx or a blocked response says nothing about the link, so it keeps the
 * retry card instead of claiming the app is unregistered.
 */
export function classifyReturnAppResolveFailure(
  error: unknown
): ReturnUrlFailureKind {
  return error instanceof Error && error.message === INVALID_RETURN_URL_MESSAGE
    ? 'invalid'
    : 'handoff';
}

/**
 * Resolves the app a sign-in returns to: a static internal or managed app, the
 * registry app the private login view named, or, only without that view, the
 * cross-app return resolve.
 */
export function useReturnApp({
  loginView,
  returnUrl,
  searchParams,
}: {
  loginView: LoginViewState | undefined;
  returnUrl: string | null;
  searchParams: Pick<URLSearchParams, 'get'>;
}) {
  const localReturnPath = useMemo(
    () => getSafeLocalReturnPath(returnUrl),
    [returnUrl]
  );
  const staticReturnApp = useMemo(
    () => getStaticReturnApp(returnUrl, localReturnPath),
    [localReturnPath, returnUrl]
  );
  // The private login view validates external returns on the server with the
  // same registry matcher as the mint; when it named the app, it is the only
  // validator, so a second client check can never contradict it.
  const viewReturnApp = loginView?.data?.returnApp ?? null;
  const awaitingLoginView = Boolean(loginView?.pending);
  const shouldResolveReturnApp = Boolean(
    returnUrl && !localReturnPath && !staticReturnApp && !viewReturnApp
  );
  const {
    data: resolvedReturnApp,
    error: resolveReturnAppError,
    isError: didFailToResolveReturnApp,
    // isPending stays true while a request is paused offline, unlike
    // isLoading, so a provider never starts before an unverified target.
    isPending: isResolvingConfiguredReturnApp,
    refetch: refetchResolvedReturnApp,
  } = useQuery({
    enabled: shouldResolveReturnApp && !awaitingLoginView,
    queryFn: async (): Promise<ResolveCrossAppReturnUrlResponse> => {
      const result = await resolveCrossAppReturnUrlWithInternalApi({
        returnUrl: returnUrl ?? '',
      });

      if (result.error === INVALID_RETURN_URL_MESSAGE) {
        const fallback = registeredOriginFallbackSchema.safeParse(
          result.registeredOriginFallback
        );
        if (fallback.success)
          return { registeredOriginFallback: fallback.data };
      }

      if (result.error || !result.targetApp) {
        throw new Error(result.error ?? 'Return app could not be resolved');
      }

      return { appName: result.appName, targetApp: result.targetApp };
    },
    queryKey: ['auth', 'cross-app-return', returnUrl],
    retry: false,
    staleTime: 60_000,
  });
  const returnApp =
    staticReturnApp ??
    viewReturnApp?.id ??
    resolvedReturnApp?.targetApp ??
    null;
  const resolveReturnAppForConfirmation =
    useCallback(async (): Promise<ReturnAppForConfirmation> => {
      if (returnApp) return { targetApp: returnApp };
      if (!shouldResolveReturnApp)
        return { targetApp: null, failureKind: 'invalid' };

      const { data, error } = await refetchResolvedReturnApp();
      if (error) {
        return {
          targetApp: null,
          failureKind: classifyReturnAppResolveFailure(error),
        };
      }
      if (data?.targetApp) return { targetApp: data.targetApp };
      return { targetApp: null, failureKind: 'invalid' };
    }, [refetchResolvedReturnApp, returnApp, shouldResolveReturnApp]);
  const isResolvingReturnApp =
    shouldResolveReturnApp &&
    (awaitingLoginView || isResolvingConfiguredReturnApp);
  const isRegisteredInternalAppReturn =
    staticReturnApp !== null &&
    staticReturnApp !== 'web' &&
    staticReturnApp !== 'platform' &&
    staticReturnApp !== MANAGED_TUTURUUU_RETURN_APP;
  const requiresReturnAppConfirmation = requiresAccountConfirmationForReturnApp(
    returnApp,
    isRegisteredInternalAppReturn,
    searchParams.get('confirmAccount') === '1'
  );
  const returnAppName =
    viewReturnApp?.name ??
    resolvedReturnApp?.appName ??
    getReturnAppName(returnApp);

  const registeredOriginFallback = didFailToResolveReturnApp
    ? undefined
    : resolvedReturnApp?.registeredOriginFallback;
  const resolvedReturnUrlFailure =
    shouldResolveReturnApp &&
    returnUrl &&
    (didFailToResolveReturnApp || registeredOriginFallback)
      ? {
          kind: registeredOriginFallback
            ? ('invalid' as const)
            : classifyReturnAppResolveFailure(resolveReturnAppError),
          returnUrl,
        }
      : null;

  return {
    isRegisteredInternalAppReturn,
    isResolvingReturnApp,
    localReturnPath,
    resolveReturnAppForConfirmation,
    requiresReturnAppConfirmation,
    registeredOriginFallback,
    resolvedReturnUrlFailure,
    returnAppName,
  };
}
