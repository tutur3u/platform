/** Build-time configuration, embedded by `app.config.ts`. */
export type Env = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  /** Platform origin that serves `/api/v1/auth/*` and the parent API. */
  apiBaseUrl: string;
  /** Public Turnstile site key, the same one apps/mobile is built with. */
  turnstileSiteKey: string;
  /** The domain registered in the Turnstile widget's allowed domains. */
  turnstileBaseUrl: string;
  /** True in builds made with the center's alert credentials. */
  pushEnabled: boolean;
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
    pushEnabled: extra?.pushEnabled === true,
  };
}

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
  // Production sign-in rejects password and code-send without a token.
  if (!env.turnstileSiteKey) missing.push('TURNSTILE_SITE_KEY');
  if (!isHttps(env.turnstileBaseUrl)) missing.push('TURNSTILE_BASE_URL');
  return missing;
}
