import { ClientProviders } from '@tuturuuu/satellite/client-providers';
import { InstantThemeSwap } from '@tuturuuu/ui/custom/instant-theme-swap';
import { ProductionIndicator } from '@tuturuuu/ui/custom/production-indicator';
import { TailwindIndicator } from '@tuturuuu/ui/custom/tailwind-indicator';
import { tuturuuuThemeProviderProps } from '@tuturuuu/ui/custom/theme-provider-preset';
import { VersionBadge } from '@tuturuuu/ui/custom/version-badge';
import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router';
import { type ReactNode, Suspense } from 'react';
import { useLocaleMessages } from './locale-messages';
import { MeetParamsContext } from './next-navigation';
import { MeetThemeProvider as ThemeProvider } from './theme-provider';
import { LocalizedMeetToaster } from '../features/meet-toaster';

function LocaleMessages({
  locale,
  children,
}: {
  locale: string;
  children: ReactNode;
}) {
  const messages = useLocaleMessages(locale);
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}

export function AppProviders({
  locale,
  actorId,
  showVersionBadge,
  params,
  children,
}: {
  locale: string;
  actorId?: string;
  showVersionBadge: boolean;
  params: Record<string, string>;
  children: ReactNode;
}) {
  return (
    <ThemeProvider {...tuturuuuThemeProviderProps}>
      <InstantThemeSwap />
      <Suspense fallback={null}>
        <LocaleMessages locale={locale}>
          <MeetParamsContext value={params}>
            <NuqsAdapter>
              <ClientProviders
                key={actorId ?? 'anonymous'}
                actorId={actorId}
                currentApp="meet"
              >
                {children}
                {showVersionBadge && (
                  <VersionBadge
                    release={getPlatformReleaseInfo('Tuturuuu Meet')}
                  />
                )}
                <TailwindIndicator />
                <ProductionIndicator />
                <LocalizedMeetToaster />
              </ClientProviders>
            </NuqsAdapter>
          </MeetParamsContext>
        </LocaleMessages>
      </Suspense>
    </ThemeProvider>
  );
}
