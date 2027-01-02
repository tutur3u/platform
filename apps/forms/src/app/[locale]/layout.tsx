import { OpenInApp } from '@tuturuuu/ui/custom/open-in-app';
import { SatelliteVersionBadge } from '@tuturuuu/satellite/version-badge';
import { ProductionIndicator } from '@tuturuuu/ui/custom/production-indicator';
import { StaffToolbar } from '@tuturuuu/ui/custom/staff-toolbar';
import { TailwindIndicator } from '@tuturuuu/ui/custom/tailwind-indicator';
import { Toaster } from '@tuturuuu/ui/sonner';
import { font, generateCommonMetadata } from '@tuturuuu/utils/common/nextjs';
import { cn } from '@tuturuuu/utils/format';
import { resolveRootLocale } from '@tuturuuu/utils/i18n-root-locale';
import type { Metadata } from 'next';
import { locale as getRootLocale } from 'next/root-params';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import { type ReactNode, Suspense } from 'react';
import { FormsIntlProvider } from '@/components/forms-intl-provider';
import { FormsQueryProvider } from '@/components/forms-query-provider';
import { FormsThemeProvider } from '@/components/forms-theme-provider';
import { BASE_URL } from '@/constants/common';
import { supportedLocales } from '@/i18n/routing';
import '@tuturuuu/ui/globals.css';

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
        en: 'Forms is the Tuturuuu surface for building, sharing, and analyzing workspace forms and their responses.',
        vi: 'Forms là bề mặt của Tuturuuu để tạo, chia sẻ và phân tích biểu mẫu cùng phản hồi của workspace.',
      },
      indexable: false,
      keywords: [
        'form builder',
        'survey builder',
        'form responses',
        'form analytics',
      ],
      name: 'Forms',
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
          'overflow-y-auto bg-root-background text-foreground antialiased',
          font.className
        )}
      >
        <Suspense fallback={null}>
          <FormsIntlProvider>
            {/* The form studio drives its active tab/page through `useQueryState`,
                which throws without a framework adapter mounted above it. */}
            <NuqsAdapter>
              <FormsThemeProvider>
                <FormsQueryProvider>
                  {children}
                  <OpenInApp />
                  <Suspense fallback={null}>
                    <SatelliteVersionBadge appName="Forms" />
                  </Suspense>
                </FormsQueryProvider>
              </FormsThemeProvider>
            </NuqsAdapter>
          </FormsIntlProvider>
        </Suspense>
        <TailwindIndicator />
        <ProductionIndicator />
        <StaffToolbar />
        <Toaster />
      </body>
    </html>
  );
}
