import { type CookieOptions, createServerClient } from '@supabase/ssr';
import { getSupabaseCookieOptions } from '@tuturuuu/supabase/next/common';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { QaStore } from './store';
import { QaStoreError } from './store';

export interface QaSessionCookie {
  name: string;
  value: string;
  domain?: string;
  path: string;
  sameSite: 'Lax' | 'Strict' | 'None';
  secure: boolean;
  httpOnly: boolean;
  maxAge?: number;
}

export interface QaSessionResult {
  userId: string;
  email: string;
  runId: string;
  /** The account (and every session it holds) is deleted at this time. */
  expiresAt: string;
  origin: string;
  cookies: QaSessionCookie[];
  session: { accessToken: string; refreshToken: string; expiresAt: number };
}

export interface QaSessionDeps {
  store: Pick<QaStore, 'recordSession'>;
  admin: Pick<TypedSupabaseClient, 'auth'>;
  supabaseUrl: string;
  publishableKey: string;
  cookieOptions: (origin: string) => CookieOptions & { name?: string };
  fetch?: typeof fetch;
}

export class QaAuthRateLimitError extends Error {
  constructor(readonly retryAfter: number) {
    super('QA Auth verification is rate limited');
  }
}

function sessionFailure(
  stage: 'generateLink' | 'verifyOtp' | 'cookie',
  error?: { status?: number; code?: string } | null,
  retryAfter?: string | null
): never {
  const status = retryAfter !== undefined ? 429 : error?.status;
  const providerStatus =
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
      ? status
      : null;
  const code = error?.code;
  const providerCode =
    code === 'over_request_rate_limit' ||
    code === 'over_email_send_rate_limit' ||
    code === 'otp_expired' ||
    code === 'user_not_found' ||
    code === 'unexpected_failure'
      ? code
      : null;
  console.warn('QA auth session mint failed', {
    stage,
    providerStatus,
    providerCode,
  });
  if (providerStatus === 429) {
    const delay =
      retryAfter && /^\d+$/.test(retryAfter)
        ? Math.max(1, Number(retryAfter))
        : retryAfter
          ? Math.max(
              1,
              Math.ceil((Date.parse(retryAfter) - Date.now()) / 1_000)
            )
          : NaN;
    throw new QaAuthRateLimitError(
      Number.isSafeInteger(delay) && delay > 0 ? delay : 300
    );
  }
  throw new QaStoreError('Unable to mint a QA session', 503);
}

function sameSite(
  value: CookieOptions['sameSite']
): QaSessionCookie['sameSite'] {
  if (value === 'strict' || value === true) return 'Strict';
  if (value === 'none') return 'None';
  return 'Lax';
}

/**
 * Mints a fresh browser session for a live QA account without its password:
 * an admin-generated magic-link token is verified server-side and the
 * resulting Supabase SSR cookies are returned for automation storage state.
 * Nothing is emailed. The mint is audited before any token exists.
 */
export async function mintQaSession(
  deps: QaSessionDeps,
  userId: string,
  operatorUserId: string,
  origin: string
): Promise<QaSessionResult> {
  const grant = await deps.store.recordSession(userId, operatorUserId);
  if (!grant) throw new QaStoreError('QA test account is not active', 404);

  const link = await deps.admin.auth.admin.generateLink({
    type: 'magiclink',
    email: grant.email,
  });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || link.data?.user?.id !== userId || !tokenHash)
    sessionFailure('generateLink', link.error);

  const jar = new Map<
    string,
    { name: string; value: string; options: CookieOptions }
  >();
  const options = deps.cookieOptions(origin);
  let retryAfter: string | null | undefined;
  const client = createServerClient(deps.supabaseUrl, deps.publishableKey, {
    cookieOptions: options,
    cookies: {
      getAll: () => [...jar.values()],
      setAll: (changes) => {
        for (const cookie of changes) {
          if (cookie.options.maxAge === 0) jar.delete(cookie.name);
          else jar.set(cookie.name, cookie);
        }
      },
    },
    global: {
      fetch: async (url, init) => {
        const response = await (deps.fetch ?? fetch)(url, {
          ...init,
          redirect: 'error',
        });
        if (response.status === 429)
          retryAfter = response.headers.get('Retry-After');
        return response;
      },
    },
  });
  const verified = await client.auth.verifyOtp({
    type: 'magiclink',
    token_hash: tokenHash,
  });
  const session = verified.data.session;
  if (
    retryAfter !== undefined ||
    verified.error ||
    verified.data.user?.id !== userId ||
    verified.data.user.app_metadata?.qa_test !== true ||
    !session
  ) {
    sessionFailure('verifyOtp', verified.error, retryAfter);
  }

  if (jar.size === 0) sessionFailure('cookie');

  return {
    userId,
    email: grant.email,
    runId: grant.runId,
    expiresAt: grant.expiresAt,
    origin,
    cookies: [...jar.values()].map(({ name, value, options: cookie }) => ({
      name,
      value,
      ...(cookie.domain ? { domain: cookie.domain } : {}),
      path: cookie.path ?? '/',
      sameSite: sameSite(cookie.sameSite),
      secure: Boolean(cookie.secure) || origin.startsWith('https://'),
      httpOnly: Boolean(cookie.httpOnly),
      ...(typeof cookie.maxAge === 'number' ? { maxAge: cookie.maxAge } : {}),
    })),
    session: {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at ?? 0,
    },
  };
}

/**
 * A requested origin must share this deployment's session cookie scope, so a
 * minted session can only be used against first-party Tuturuuu apps.
 */
export function resolveSessionOrigin(
  requestOrigin: string,
  requested: string | undefined,
  supabaseUrl: string
) {
  if (!requested) return requestOrigin;
  const origin = new URL(requested).origin;
  if (origin === requestOrigin) return origin;
  const scope = getSupabaseCookieOptions(supabaseUrl, requestOrigin).domain;
  const candidate = getSupabaseCookieOptions(supabaseUrl, origin);
  return scope && candidate.domain === scope && origin.startsWith('https://')
    ? origin
    : null;
}
