import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useRouter,
} from '@tanstack/react-router';
import { StatusPage } from '@tuturuuu/ui/custom/status-page';
import type { ReactNode } from 'react';
import { WorldsShell } from '../components/shell/WorldsShell.tsx';
import { getWorldsConsolidationGate } from '../lib/consolidation-gate.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
  useWorldsLocation,
  validateWorldsSearch,
  worldsSectionForRoute,
} from '../lib/route-state.ts';
import { WORLDS_THEME_INIT_SCRIPT } from '../lib/theme-script.ts';
import { WORLDS_BASE_PATH } from '../mount.ts';
import styles from '../worlds.css?url';

export const Route = createRootRoute({
  validateSearch: validateWorldsSearch,
  beforeLoad: () => getWorldsConsolidationGate(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Tuturuuu Worlds' },
    ],
    links: [{ rel: 'stylesheet', href: styles }],
  }),
  component: RootLayout,
  shellComponent: RootDocument,
  notFoundComponent: WorldsNotFound,
  errorComponent: WorldsError,
});

function RootDocument({ children }: { children: ReactNode }) {
  const language = useWorldsLocale();
  return (
    // The theme script sets the class before hydration.
    <html lang={language} suppressHydrationWarning>
      <head>
        <script
          data-cfasync="false"
          suppressHydrationWarning
          // oxlint-disable-next-line react/no-danger -- a constant script; text children would be escaped
          dangerouslySetInnerHTML={{ __html: WORLDS_THEME_INIT_SCRIPT }}
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootLayout() {
  const locale = useWorldsLocale();
  const consolidationEnabled = useConsolidationEnabled();
  const { href, fullPath } = useWorldsLocation();
  return (
    <WorldsShell
      locale={locale}
      activeSection={worldsSectionForRoute(fullPath)}
      currentHref={href}
      preview={consolidationEnabled}
    >
      <Outlet />
    </WorldsShell>
  );
}

function WorldsNotFound() {
  return (
    <StatusPage
      variant="not-found"
      locale={useWorldsLocale()}
      appName="Worlds"
      appHref={WORLDS_BASE_PATH}
    />
  );
}

function WorldsError() {
  const router = useRouter();
  return (
    <StatusPage
      variant="error"
      locale={useWorldsLocale()}
      appName="Worlds"
      appHref={WORLDS_BASE_PATH}
      // Reruns the failed loader; resetting the boundary alone rethrows.
      onRetry={() => void router.invalidate()}
    />
  );
}
