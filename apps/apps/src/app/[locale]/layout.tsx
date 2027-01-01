import '@tuturuuu/ui/globals.css';

import { TailwindIndicator } from '@tuturuuu/ui/custom/tailwind-indicator';
import { Toaster } from '@tuturuuu/ui/sonner';
import { font, generateCommonMetadata } from '@tuturuuu/utils/common/nextjs';
import { cn } from '@tuturuuu/utils/format';
import { resolveRootLocale } from '@tuturuuu/utils/i18n-root-locale';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { locale as getRootLocale } from '@tuturuuu/start-bridge/next/root-params';
import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { Providers } from '@/components/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { BASE_URL } from '@/constants/common';
import { supportedLocales } from '@/i18n/routing';

export { viewport } from '@tuturuuu/utils/common/nextjs';

interface Props {
  children: ReactNode;
  params: Promise<{
    locale: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return generateCommonMetadata({
    config: {
      description: {
        en: 'Central Tuturuuu app gateway for opening workspace, productivity, operations, learning, and AI apps.',
        vi: 'Cổng ứng dụng Tuturuuu để mở các công cụ workspace, năng suất, vận hành, học tập và AI.',
      },
      indexable: true,
      keywords: [
        'Tuturuuu apps',
        'workspace apps',
        'productivity platform',
        'business applications',
      ],
      name: 'Tuturuuu Apps',
      url: BASE_URL,
    },
    params,
  });
}

export function generateStaticParams() {
  return supportedLocales.map((locale) => ({ locale }));
}

export default async function RootLayout({ children }: Props) {
  const locale = await resolveRootLocale(
    supportedLocales,
    await getRootLocale()
  );

  return (
    <html lang={locale} suppressHydrationWarning>
      <body
        className={cn(
          'min-h-screen overflow-y-auto bg-root-background text-foreground antialiased',
          font.className
        )}
      >
        <Suspense>
          <Providers appName="Tuturuuu Apps" nonce={requestNonce()}>
            {children}
          </Providers>
        </Suspense>
        <TailwindIndicator />
        <Toaster />
      </body>
    </html>
  );
}
