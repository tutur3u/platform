import { isLocalDevServer } from '@tuturuuu/start-bridge/dev-server';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import {
  getTuturuuuPortlessAppOrigin,
  type TuturuuuPortlessAppName,
} from '@tuturuuu/utils/portless';

type Environment = Record<string, string | undefined>;

/**
 * The Web app a dev server talks to: the first address the developer's
 * environment names, else the local Web app. An address that belongs to
 * another Tuturuuu app is skipped.
 */
export function developerWebOrigin(env: Environment): string {
  return resolveInternalAppUrl({
    appName: 'platform',
    candidates: [
      env.INTERNAL_WEB_API_ORIGIN,
      env.WEB_APP_URL,
      env.NEXT_PUBLIC_WEB_APP_URL,
    ],
    fallback: getTuturuuuPortlessAppOrigin('platform'),
  });
}

/**
 * The addresses of an app whose deployment profile fixes them, for the local
 * dev server only: tokens, session reads and sign-in would otherwise go to
 * staging. `undefined` in every build, which keeps the profile's addresses.
 */
export function localDevAppUrls(
  app: TuturuuuPortlessAppName
): { appUrl: string; webUrl: string } | undefined {
  if (!isLocalDevServer()) return undefined;
  return {
    appUrl: getTuturuuuPortlessAppOrigin(app),
    webUrl: developerWebOrigin(process.env),
  };
}
