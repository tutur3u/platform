import { OfflineProvider } from '@tuturuuu/offline/provider';
import { ProductionIndicator } from '@tuturuuu/ui/custom/production-indicator';
import { StaffToolbar } from '@tuturuuu/ui/custom/staff-toolbar';
import { TailwindIndicator } from '@tuturuuu/ui/custom/tailwind-indicator';
import { Providers } from '@/components/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { siteConfig } from '@/constants/configs';
import { clientMessageGroups } from '@/i18n/client-messages.bridge.gen';
import { supportedLocales } from '@/i18n/routing';
import '@tuturuuu/ui/globals.css';
import { Toaster } from '@tuturuuu/ui/sonner';
import { font, generateCommonMetadata } from '@tuturuuu/utils/common/nextjs';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { cn } from '@tuturuuu/utils/format';
import { resolveRootLocale } from '@tuturuuu/utils/i18n-root-locale';
import type { Metadata } from 'next';
import { locale as getRootLocale } from 'next/root-params';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import type { ReactNode } from 'react';
import { Suspense } from 'react';

export { viewport } from '@tuturuuu/utils/common/nextjs';

interface Props {
  children: ReactNode;
  params: Promise<{
    locale: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const metadata = await generateCommonMetadata({
    config: {
      description: {
        en: 'Manage Tuturuuu CMS content, preview delivery, and control workspace publishing from a dedicated editorial workspace.',
        vi: 'Quản lý nội dung Tuturuuu CMS, xem trước phân phối và điều khiển xuất bản workspace từ một không gian biên tập chuyên dụng.',
      },
      indexable: false,
      keywords: [
        'content management system',
        'headless CMS',
        'content publishing',
        'editorial workflow',
      ],
      name: siteConfig.name,
      url: siteConfig.url,
      ogImage: siteConfig.ogImage,
    },
    params,
  });

  return metadata;
}

export function generateStaticParams() {
  return supportedLocales.map((locale) => ({
    locale,
    wsId: ROOT_WORKSPACE_ID,
  }));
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
          'overflow-y-auto bg-root-background antialiased',
          font.className
        )}
      >
        <OfflineProvider register={false}>
          <NuqsAdapter>
            <Suspense>
              <Providers
                appName={siteConfig.name}
                clientMessageGroups={clientMessageGroups}
                nonce={requestNonce()}
              >
                {children}
              </Providers>
            </Suspense>
          </NuqsAdapter>
          <TailwindIndicator />
          <ProductionIndicator />
          <StaffToolbar />
          <Toaster />
        </OfflineProvider>
      </body>
    </html>
  );
}
