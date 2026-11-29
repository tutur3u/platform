import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';

export const SUPABASE_AUTH_COOKIE = 'sb-satellite-fixture-auth-token';
export const APP_COOKIE = `${APP_SESSION_COOKIE_NAME}=ttr_app_companion`;
export const WEB_APP_COOKIE = `${WEB_APP_SESSION_COOKIE_NAME}=ttr_app_web`;
export const SUPABASE_COOKIE = `${SUPABASE_AUTH_COOKIE}=actor-a`;
export const SUPABASE_BEARER = 'Bearer eyJ.actor-a.signature';

/** Models createClient's isolation of app credentials from Supabase auth. */
export function mockIsolatedClient(request?: Pick<Request, 'headers'>) {
  const cookies = request?.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim());
  return Boolean(
    request &&
    (getBearerAppCoordinationToken(request) ||
      cookies?.includes(`${APP_LOGOUT_COOKIE_NAME}=1`) ||
      cookies?.some((part) => part.startsWith(`${APP_SESSION_COOKIE_NAME}=`)))
  );
}
