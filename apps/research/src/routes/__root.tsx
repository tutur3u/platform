import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router';
import {
  trustedTypesHeadScript,
  appBaseHeadScript as securityAppBaseHeadScript,
} from '@tuturuuu/start-bridge/start/base-path';
import { createBridgeStatusComponents } from '@tuturuuu/start-bridge/start/status-route';
import type { ReactNode } from 'react';
import { researchMessages } from '../i18n';
import { loadLocale } from '../lib/server-fns';
import './styles.css';

const { BridgeNotFound, BridgeError } = createBridgeStatusComponents({
  appName: 'Research',
});

export const Route = createRootRoute({
  notFoundComponent: BridgeNotFound,
  errorComponent: BridgeError,
  beforeLoad: async () => ({ preferredLocale: await loadLocale() }),
  loader: ({ context }) => context.preferredLocale,
  head: ({ loaderData }) => {
    const copy = researchMessages(loaderData ?? 'en').app;
    return {
      scripts: [
        securityAppBaseHeadScript(),
        trustedTypesHeadScript(),
        {
          children:
            "document.documentElement.classList.toggle('dark',matchMedia('(prefers-color-scheme: dark)').matches)",
        },
      ],
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'robots', content: 'noindex, nofollow' },
        { title: copy.title },
        { name: 'description', content: copy.description },
      ],
    };
  },
  shellComponent: Document,
});

function Document({ children }: { children: ReactNode }) {
  const locale = Route.useLoaderData() ?? 'en';
  return (
    // Sorbet is the Research theme; tokens follow light and dark.
    <html lang={locale} data-ui="sorbet" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="min-h-dvh bg-background text-foreground antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
