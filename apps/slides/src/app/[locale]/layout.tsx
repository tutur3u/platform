import { OpenInApp } from '@tuturuuu/ui/custom/open-in-app';
import '@tuturuuu/ui/globals.css';
import { Providers } from '@tuturuuu/satellite/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { NuqsAdapter } from '@tuturuuu/ui/nuqs-adapter';
import { Toaster } from '@tuturuuu/ui/sonner';
import { generateCommonMetadata } from '@tuturuuu/utils/common/metadata';
import { resolveRootLocale } from '@tuturuuu/utils/i18n-root-locale';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { locale as getRootLocale } from '@tuturuuu/start-bridge/next/root-params';
import type { ReactNode } from 'react';
import { BASE_URL } from '@/constants/common';
import { supportedLocales } from '@/i18n/routing';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return generateCommonMetadata({
    config: {
      description: {
        en: 'Create and present decks in your Tuturuuu workspace.',
        vi: 'Tạo và trình chiếu bài trình chiếu trong không gian làm việc Tuturuuu.',
      },
      indexable: false,
      keywords: ['slides', 'presentations', 'presenter view'],
      name: 'Tuturuuu Slides',
      url: BASE_URL,
    },
    params,
  });
}

export default async function Layout({ children }: { children: ReactNode }) {
  const locale = await resolveRootLocale(
    supportedLocales,
    await getRootLocale()
  );
  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="bg-root-background antialiased">
        <Providers
          appName="Tuturuuu Slides"
          currentApp="slides"
          nonce={requestNonce()}
        >
          <NuqsAdapter>
            <div className="min-h-dvh">{children}</div>
            <OpenInApp />
          </NuqsAdapter>
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
