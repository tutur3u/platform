import { sanitizeLogValue } from '@tuturuuu/utils/log-sanitizer';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import type { exchangeGoogleCalendarCode } from './google-oauth-code-exchange';

const OAUTH_DEBUG_ENV_KEY = 'TUTURUUU_CALENDAR_OAUTH_DEBUG';

export function calendarOAuthDebug(...args: unknown[]) {
  if (process.env[OAUTH_DEBUG_ENV_KEY] !== '1') {
    return;
  }

  console.debug(...args.map((arg) => sanitizeLogValue(arg)));
}

type ExchangeCode = Extract<
  Awaited<ReturnType<typeof exchangeGoogleCalendarCode>>,
  { ok: false }
>['providerCode'];

export function oauthDatabaseCode(code: unknown) {
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/u.test(code)
    ? code
    : 'database_error';
}

// Keep messages, URLs and provider exception objects out of connection logs.
export function logOAuthFailure(
  provider: CalendarOAuthProvider | 'unknown',
  stage:
    | 'start'
    | 'account_name'
    | 'callback'
    | 'membership'
    | 'exchange'
    | 'profile'
    | 'lookup'
    | 'insert'
    | 'update'
    | 'workspace'
    | 'discovery'
    | 'finish',
  code:
    | ExchangeCode
    | 'cancelled'
    | 'unavailable'
    | 'provider_unavailable'
    | 'missing_verifier'
    | 'missing_identity'
    | 'scope_missing'
    | 'database_error'
    | 'other_account'
    | { databaseCode: unknown },
  status?: number | null
) {
  console.error('calendar.oauth.failure', {
    provider,
    stage,
    code:
      typeof code === 'string' ? code : oauthDatabaseCode(code.databaseCode),
    ...(provider === 'google' &&
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
      ? { status }
      : {}),
  });
}
