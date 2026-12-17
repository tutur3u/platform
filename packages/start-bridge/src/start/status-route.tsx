import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import {
  type ErrorComponentProps,
  useLocation,
  useRouter,
} from '@tanstack/react-router';
import {
  resolveStatusPageLocale,
  StatusPage,
  type StatusPageProps,
} from '@tuturuuu/ui/custom/status-page';
import { useEffect } from 'react';
import { runtimeAppBase, withAppBase } from '../core/app-url';
import {
  isBridgeSessionExpiredError,
  reloadForSignIn,
  reloadForSignInOnce,
} from './session-expired';

/** App identity for the shared not-found and error pages. */
export interface BridgeStatusOptions {
  /** Product name beside the logo, e.g. `Tasks`. */
  appName?: string;
  /** App-relative search page, when the app has one. */
  searchPath?: string;
  /** App-relative help page, when the app has one. */
  helpPath?: string;
}

/**
 * Locale from the app-relative path's first segment (`/vi/...`), with the
 * mount base (`/tasks`) removed first.
 */
export function bridgeStatusLocale(pathname: string, base = runtimeAppBase()) {
  const relative =
    base && (pathname === base || pathname.startsWith(`${base}/`))
      ? pathname.slice(base.length) || '/'
      : pathname;
  return resolveStatusPageLocale(relative);
}

function useStatusProps(
  options: BridgeStatusOptions
): Omit<StatusPageProps, 'variant'> {
  const pathname = useLocation({ select: (location) => location.pathname });
  return {
    appName: options.appName,
    // A named app links its start page; an unnamed one (marketing) is home.
    appHref: options.appName ? withAppBase('/') : undefined,
    searchHref: options.searchPath
      ? withAppBase(options.searchPath)
      : undefined,
    helpHref: options.helpPath ? withAppBase(options.helpPath) : undefined,
    locale: bridgeStatusLocale(pathname),
  };
}

export function createBridgeStatusComponents(
  options: BridgeStatusOptions = {}
) {
  function BridgeNotFound() {
    return <StatusPage {...useStatusProps(options)} variant="not-found" />;
  }

  function BridgeError({ error, reset }: ErrorComponentProps) {
    const router = useRouter();
    const props = useStatusProps(options);
    const sessionExpired = isBridgeSessionExpiredError(error);
    // Only a page being entered reloads by itself: nothing on it was typed
    // yet. A revalidation of the page on screen never does (see page-route).
    const autoReload =
      sessionExpired && (error as { autoReload?: unknown }).autoReload === true;
    useEffect(() => {
      if (autoReload) reloadForSignInOnce();
    }, [autoReload]);
    if (sessionExpired)
      return (
        <StatusPage
          {...props}
          onRetry={reloadForSignIn}
          variant="session-expired"
        />
      );
    if (import.meta.env?.SSR)
      console.error('Page render failed', safeErrorFields(error));
    return (
      <StatusPage
        {...props}
        onRetry={() => {
          reset();
          void router.invalidate();
        }}
        variant="error"
      />
    );
  }

  return { BridgeNotFound, BridgeError };
}
