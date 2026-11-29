import '@tuturuuu/ui/globals.css';
import { Providers } from '@tuturuuu/satellite/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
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
        en: 'Spaces, pages and runbooks in your Tuturuuu workspace.',
        vi: 'Không gian, trang và tài liệu vận hành trong không gian làm việc Tuturuuu.',
      },
      indexable: false,
      keywords: ['wiki', 'knowledge base', 'team handbook'],
      name: 'Tuturuuu Wiki',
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
          appName="Tuturuuu Wiki"
          currentApp="wiki"
          nonce={requestNonce()}
        >
          <main className="min-h-dvh pb-24 md:pb-0">{children}</main>
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
