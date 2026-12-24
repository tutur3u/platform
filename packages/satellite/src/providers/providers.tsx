import type { AppSessionTargetApp } from '@tuturuuu/auth/app-session';
import { InstantThemeSwap } from '@tuturuuu/ui/custom/instant-theme-swap';
import { SorbetPrePaintScript } from '@tuturuuu/ui/custom/sorbet-pre-paint';
import { tuturuuuThemeProviderProps } from '@tuturuuu/ui/custom/theme-provider-preset';
import { pickClientMessages } from '@tuturuuu/utils/client-messages';
import {
  getLaunchableAppByTitle,
  type LaunchableAppSlug,
} from '@tuturuuu/utils/launchable-apps';
import { connection } from 'next/server';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { ThemeProvider as DefaultThemeProvider } from 'next-themes';
import { type ReactNode, Suspense } from 'react';
import { getSatelliteAppSessionUser } from '../auth';
import { SatelliteVersionBadge } from '../components/version-badge-gate';
import { ClientProviders } from './client-providers';

export function Providers({
  appName = 'Tuturuuu App',
  children,
  clientMessageGroups,
  currentApp,
  loadingFallback = null,
  nonce,
  sessionApp,
  themeProvider: ThemeProvider = DefaultThemeProvider,
}: {
  appName?: string;
  children: ReactNode;
  /**
   * The message groups the app's browser code uses (the generated list of
   * `clientMessages` in start-bridge.routes.json). Without it every page
   * carries the app's whole message file.
   */
  clientMessageGroups?: readonly string[];
  currentApp?: LaunchableAppSlug;
  loadingFallback?: ReactNode;
  /**
   * The response's CSP script nonce. Apps served under a strict script policy
   * (the Start bridge) pass it so the theme and Sorbet pre-paint scripts run
   * before hydration instead of being blocked.
   */
  nonce?: string;
  /**
   * The app-session audience, when it differs from the launcher slug (Docs
   * launches as `documents` and verifies `docs-app` sessions).
   */
  sessionApp?: AppSessionTargetApp;
  themeProvider?: typeof DefaultThemeProvider;
}) {
  const launchableApp =
    currentApp ??
    getLaunchableAppByTitle(appName)?.slug ??
    getLaunchableAppByTitle(appName.replace(/^Tuturuuu\s+/i, ''))?.slug;

  const IntlProvider = clientMessageGroups
    ? intlProviderWith(clientMessageGroups)
    : NextIntlClientProvider;

  return (
    <ThemeProvider {...tuturuuuThemeProviderProps} nonce={nonce}>
      <InstantThemeSwap nonce={nonce} />
      <SorbetPrePaintScript nonce={nonce} />
      {/*
        ThemeProvider stays ABOVE the Suspense boundary on purpose. next-themes
        injects a no-flash <script>; when that script lives inside a Suspense
        subtree React re-renders it on the client. The intl provider stays
        inside because resolving its request config can access runtime data.
      */}
      <Suspense fallback={loadingFallback}>
        <IntlProvider>
          <VerifiedClientProviders
            currentApp={launchableApp}
            sessionApp={sessionApp ?? launchableApp}
          >
            {children}
            <Suspense fallback={null}>
              <SatelliteVersionBadge
                appName={appName}
                sessionApp={sessionApp ?? launchableApp}
              />
            </Suspense>
          </VerifiedClientProviders>
        </IntlProvider>
      </Suspense>
    </ThemeProvider>
  );
}

function intlProviderWith(groups: readonly string[]) {
  return async function ClientMessagesProvider({
    children,
  }: {
    children: ReactNode;
  }) {
    return (
      <NextIntlClientProvider
        messages={pickClientMessages(await getMessages(), groups)}
      >
        {children}
      </NextIntlClientProvider>
    );
  };
}

async function VerifiedClientProviders({
  children,
  currentApp,
  sessionApp,
}: {
  children: ReactNode;
  currentApp?: LaunchableAppSlug;
  sessionApp?: AppSessionTargetApp;
}) {
  // Session verification reads the current clock even when cookies/headers
  // were resolved by an ancestor. Suspense permits suspension but does not
  // itself exclude that clock read from Cache Components prerendering.
  await connection();
  const user = sessionApp ? await getSatelliteAppSessionUser(sessionApp) : null;
  return (
    <ClientProviders
      actorId={user?.id}
      accountSync={Boolean(user?.id)}
      currentApp={currentApp}
    >
      {children}
    </ClientProviders>
  );
}
