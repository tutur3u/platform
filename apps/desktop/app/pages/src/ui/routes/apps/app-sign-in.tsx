import { Link, Navigate } from '@tanstack/react-router';
import { ArrowLeft } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  homeOf,
  isAppId,
  isPartId,
  needsOf,
  type OpenId,
} from '../../../../../src/shared/apps/list';
import { isAvailable } from '../../../../../src/shared/apps/native-availability';
import { appAbout, appName } from '../../../../../src/shared/apps/words';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { AppLogo } from './app-logo';
import { useAppActions, useApps } from './apps-api';

export function canOfferSignIn(app: string): app is OpenId {
  return (
    (isPartId(app) || (isAppId(app) && needsOf(app) === 'account')) &&
    isAvailable(app)
  );
}

/** For an app that needs an account: what it is for, one button, and the way back. */
export function AppSignIn({ appId }: { appId: string }) {
  const { t, language } = useI18n();
  const state = useApps();
  const { signIn } = useAppActions();
  if (!canOfferSignIn(appId)) return <Navigate to="/apps" replace />;
  if (!state || state.signedIn === null) return <Page />;
  if (state.signedIn || state.offline) return <Navigate to="/apps" replace />;
  return (
    <Page className="flex min-h-full flex-col">
      <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
        <Link to="/apps">
          <ArrowLeft aria-hidden="true" />
          {t('apps.back')}
        </Link>
      </Button>
      <div className="m-auto flex w-full max-w-85 flex-col items-center gap-3 pt-4 pb-10 text-center">
        <AppLogo
          app={isPartId(appId) ? homeOf(appId) : appId}
          className="mb-2 size-22"
        />
        <h1 className="font-extrabold text-[1.625rem] leading-8 tracking-tight">
          {appName(appId, language)}
        </h1>
        <p className="text-balance text-base text-muted-foreground leading-6">
          {appAbout(appId, language)}
        </p>
        <Button
          className="mt-3 h-11 min-w-55 px-5.5"
          autoFocus
          onClick={() => signIn(appId)}
        >
          {t('apps.signIn')}
        </Button>
        <p className="text-balance text-muted-foreground text-sm">
          {t('apps.new')}
        </p>
        {state.hasOwn && (
          <p className="text-balance text-muted-foreground text-sm">
            {t('apps.stays')}
          </p>
        )}
      </div>
    </Page>
  );
}
