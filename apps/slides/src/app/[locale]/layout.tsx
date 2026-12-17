import '@tuturuuu/ui/globals.css';
import { Providers } from '@tuturuuu/satellite/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { NuqsAdapter } from '@tuturuuu/ui/nuqs-adapter';
import { Toaster } from '@tuturuuu/ui/sonner';
import { generateCommonMetadata } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { BASE_URL } from '@/constants/common';
import { getLocale } from 'next-intl/server';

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
  return (
    <html lang={await getLocale()} suppressHydrationWarning>
      <body className="bg-root-background antialiased">
        <Providers
          appName="Tuturuuu Slides"
          currentApp="slides"
          nonce={requestNonce()}
        >
          <NuqsAdapter>
            <div className="min-h-dvh">{children}</div>
          </NuqsAdapter>
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
