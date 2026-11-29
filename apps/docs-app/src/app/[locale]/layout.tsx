import '@tuturuuu/ui/globals.css';
import { Providers } from '@tuturuuu/satellite/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { Toaster } from '@tuturuuu/ui/sonner';
import type { ReactNode } from 'react';
import { getLocale } from 'next-intl/server';

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={await getLocale()} suppressHydrationWarning>
      <body className="bg-root-background antialiased">
        <Providers
          appName="Tuturuuu Docs"
          currentApp="documents"
          sessionApp="docs-app"
          nonce={requestNonce()}
        >
          <main className="min-h-dvh pb-24 md:pb-0">{children}</main>
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
