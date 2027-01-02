import { OpenInApp } from '@tuturuuu/ui/custom/open-in-app';
import { OfflineProvider } from '@tuturuuu/offline/provider';
import { calendarOfflineContract } from '@/runtime/offline-assets';
import { ProductionIndicator } from '@tuturuuu/ui/custom/production-indicator';
import { StaffToolbar } from '@tuturuuu/ui/custom/staff-toolbar';
import { TailwindIndicator } from '@tuturuuu/ui/custom/tailwind-indicator';
import { PwaStatus } from '@tuturuuu/ui/pwa-status';
import { Providers } from '@/components/providers';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { siteConfig } from '@/constants/configs';
import { supportedLocales } from '@/i18n/routing';
import '@tuturuuu/tasks-ui/globals.css';
import '@tuturuuu/ui/document-transitions.css';
import { FadeSettingInitializer } from '@tuturuuu/tasks-ui/tu-do/shared/fade-setting-initializer';
import { Toaster } from '@tuturuuu/ui/sonner';
import { font, generateCommonMetadata } from '@tuturuuu/utils/common/nextjs';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { cn } from '@tuturuuu/utils/format';
import { resolveRootLocale } from '@tuturuuu/utils/i18n-root-locale';
import type { Metadata } from 'next';
import { locale as getRootLocale } from 'next/root-params';
import { getTranslations } from 'next-intl/server';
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
  return generateCommonMetadata({
    config: {
      description: {
        en: 'AI-powered calendar with smart scheduling, time tracking, and workspace collaboration.',
        vi: 'Lịch thông minh với AI hỗ trợ lên lịch, theo dõi thời gian và cộng tác workspace.',
      },
      indexable: false,
      keywords: [
        'AI calendar',
        'smart scheduling',
        'team calendar',
        'time tracking',
      ],
      name: siteConfig.name,
      url: siteConfig.url,
      ogImage: siteConfig.ogImage,
      manifest: `${siteConfig.url}/site.webmanifest`,
      icons: { icon: '/favicon.ico', apple: '/apple-touch-icon.png' },
    },
    params,
  });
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

  const pwa = await getTranslations({ locale, namespace: 'pwa' });
  return (
    <html lang={locale} suppressHydrationWarning>
      <body
        className={cn(
          'overflow-y-auto bg-root-background antialiased',
          font.className
        )}
      >
        <OfflineProvider
          swUrl={calendarOfflineContract('/calendar').workerUrl}
          options={{ scope: calendarOfflineContract('/calendar').scope }}
        >
          <NuqsAdapter>
            <Suspense>
              <Providers appName={siteConfig.name} nonce={requestNonce()}>
                <FadeSettingInitializer />
                {children}
                <OpenInApp />
                <PwaStatus
                  labels={{
                    offline_status: pwa('offline_status'),
                    install: pwa('install'),
                    install_help: pwa('install_help'),
                    cache_help: pwa('cache_help'),
                  }}
                />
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
