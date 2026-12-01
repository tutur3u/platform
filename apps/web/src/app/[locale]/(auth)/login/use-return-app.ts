'use client';

import { useQuery } from '@tanstack/react-query';
import { resolveCrossAppReturnUrlWithInternalApi } from '@tuturuuu/internal-api/auth';
import { useMemo } from 'react';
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
    queryFn: async () => {
      const result = await resolveCrossAppReturnUrlWithInternalApi({
        returnUrl: returnUrl ?? '',
      });

      if (!result.targetApp) {
        throw new Error(
          result.error === INVALID_RETURN_URL_MESSAGE
            ? INVALID_RETURN_URL_MESSAGE
            : (result.error ?? 'Return app could not be resolved')
        );
      }

      return result;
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

  return {
    didFailToResolveReturnApp,
    isRegisteredInternalAppReturn,
    isResolvingReturnApp,
    localReturnPath,
    refetchResolvedReturnApp,
    requiresReturnAppConfirmation,
    resolveReturnAppFailureKind: classifyReturnAppResolveFailure(
      resolveReturnAppError
    ),
    returnApp,
    returnAppName,
    shouldResolveReturnApp,
  };
}
