import { parseHttpUrl } from '../logic/shared/url';

/** Build-time configuration, embedded by `app.config.ts`. */
export type Env = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  /** Platform origin that serves `/api/v1/auth/*` and workspaces. */
  apiBaseUrl: string;
  /** Public Turnstile site key, the same one apps/mobile is built with. */
  turnstileSiteKey: string;
  /** The domain registered in the Turnstile widget's allowed domains. */
  turnstileBaseUrl: string;
  /** Origin of the Tasks app, which owns `/api/v1/users/me/tasks`. */
  tasksBaseUrl: string;
  /** Origin of the Finance app, which owns wallets, transactions and budgets. */
  financeBaseUrl: string;
  /** Origin of the Calendar app, which owns the calendar routes. */
  calendarBaseUrl: string;
  /**
   * Google's public OAuth client IDs. Empty outside the store app, which then
   * offers no Google sign-in.
   */
  googleIosClientId: string;
  googleWebClientId: string;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Reads the embedded values. Only development builds fall back to local
 * services; no production key or identifier has a default.
 */
export function readEnv(
  extra: Record<string, unknown> | undefined,
  isRelease: boolean
): Env {
  return {
    supabaseUrl:
      text(extra?.supabaseUrl) || (isRelease ? '' : 'http://127.0.0.1:8001'),
    supabasePublishableKey: text(extra?.supabasePublishableKey),
    apiBaseUrl:
      text(extra?.apiBaseUrl) ||
      (isRelease ? 'https://tuturuuu.com' : 'http://127.0.0.1:7803'),
    turnstileSiteKey: text(extra?.turnstileSiteKey),
    turnstileBaseUrl: text(extra?.turnstileBaseUrl),
    tasksBaseUrl:
      text(extra?.tasksBaseUrl) ||
      (isRelease ? 'https://tasks.tuturuuu.com' : 'http://127.0.0.1:7809'),
    financeBaseUrl:
      text(extra?.financeBaseUrl) ||
      (isRelease ? 'https://finance.tuturuuu.com' : 'http://127.0.0.1:7808'),
    calendarBaseUrl:
      text(extra?.calendarBaseUrl) ||
      (isRelease ? 'https://calendar.tuturuuu.com' : 'http://127.0.0.1:7806'),
    googleIosClientId: text(extra?.googleIosClientId),
    googleWebClientId: text(extra?.googleWebClientId),
  };
}

/** Where the server keeps people's and workspaces' pictures. */
export const pictureHosts = (env: Env): string[] => {
  const storage = parseHttpUrl(env.supabaseUrl);
  return [...(storage ? [storage.host.toLowerCase()] : []), 'cdn.tuturuuu.com'];
};

export const isTurnstileConfigured = (env: Env) =>
  env.turnstileSiteKey !== '' && env.turnstileBaseUrl !== '';

const isHttps = (url: string) => url.startsWith('https://');

/** Names of values a release build needs that are missing or insecure. */
export function missingForRelease(env: Env): string[] {
  const missing: string[] = [];
  if (!isHttps(env.supabaseUrl)) missing.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!env.supabasePublishableKey) {
    missing.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  }
  if (!isHttps(env.apiBaseUrl)) missing.push('API_BASE_URL');
  if (!isHttps(env.tasksBaseUrl)) missing.push('TASKS_BASE_URL');
  if (!isHttps(env.financeBaseUrl)) missing.push('FINANCE_BASE_URL');
  if (!isHttps(env.calendarBaseUrl)) missing.push('CALENDAR_BASE_URL');
  // Production sign-in rejects password and code-send without a token.
  if (!env.turnstileSiteKey) missing.push('TURNSTILE_SITE_KEY');
  if (!isHttps(env.turnstileBaseUrl)) missing.push('TURNSTILE_BASE_URL');
  return missing;
}
