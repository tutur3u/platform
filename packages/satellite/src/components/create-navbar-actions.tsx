import { GetStartedButton } from '@tuturuuu/ui/custom/get-started-button';
import { LanguageWrapper } from '@tuturuuu/ui/custom/language-wrapper';
import { ThemeToggle } from '@tuturuuu/ui/custom/theme-toggle';
import { getTranslations } from 'next-intl/server';
import type { ComponentType } from 'react';
import { Suspense } from 'react';
import { getSatelliteAppSession } from '../auth';
import { LOCALE_COOKIE_NAME } from '../constants/common';
import { defaultLocale, supportedLocales } from '../i18n/routing';
import NotificationPopover from './notification-popover';

export function createNavbarActions(
  UserNav: ComponentType<{ hideMetadata?: boolean }>,
  { webAppUrl }: { webAppUrl?: string } = {}
) {
  return async function NavbarActions({
    hideMetadata = false,
    userId,
  }: {
    hideMetadata?: boolean;
    userId?: string;
  }) {
    const t = await getTranslations();
    const appSession = userId ? null : await getSatelliteAppSession();
    const isAuthenticated = Boolean(userId || appSession);

    return (
      <div className="relative flex w-full">
        <div className="flex w-full flex-col gap-2">
          {/* Main actions row */}
          <div className="flex w-full items-center gap-1">
            {isAuthenticated ? (
              <>
                <div className="flex-1">
                  <Suspense
                    fallback={
                      <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
                    }
                  >
                    <UserNav hideMetadata={hideMetadata} />
                  </Suspense>
                </div>
                <NotificationPopover
                  userId={userId ?? appSession?.sub}
                  webAppUrl={webAppUrl}
                />
              </>
            ) : (
              <>
                <GetStartedButton
                  text={t('common.get-started')}
                  href="/login"
                />
                <LanguageWrapper
                  cookieName={LOCALE_COOKIE_NAME}
                  defaultLocale={defaultLocale}
                  supportedLocales={supportedLocales}
                />
                <ThemeToggle />
              </>
            )}
          </div>
        </div>
      </div>
    );
  };
}
