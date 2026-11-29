import { createHash, randomBytes } from 'node:crypto';
import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { AI_CONSENT_REQUIRED_SCOPE } from '@tuturuuu/utils/ai-consent-session';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { NextResponse } from 'next/server';

export const CLI_REMOTE_LOGIN_TOKEN_PREFIX = 'ttr_rlt_';
export const CLI_REMOTE_LOGIN_MIN_TTL_SECONDS = 10;
/** Server ceiling for a remote login token, whatever the CLI requests. */
export const CLI_REMOTE_LOGIN_MAX_TTL_SECONDS = 120;
export const CLI_SESSION_DEFAULT_LABEL = 'Tuturuuu CLI';

const TOKEN_PATTERN = /^ttr_rlt_[A-Za-z0-9_-]{43}$/u;
/** A host label: no leading `-`, so it can never read as an option. */
export const CLI_REMOTE_HOST_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/u;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** 256 random bits; only its SHA-256 digest is ever stored. */
export function createRemoteLoginToken() {
  return `${CLI_REMOTE_LOGIN_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

export function hashRemoteLoginToken(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isRemoteLoginToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export function isCliSessionId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** Printable ASCII, trimmed, 1-120 characters; anything else is refused. */
export function normalizeCliSessionLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.trim().replace(/\s+/gu, ' ');
  if (!label || label.length > 120 || !/^[\x20-\x7E]+$/u.test(label)) {
    return null;
  }
  return label;
}

/** Label for a browser login, from the CLI's `X-CLI-Session-Name`. */
export function readCliSessionLabel(request: Pick<Request, 'headers'>) {
  return (
    normalizeCliSessionLabel(request.headers.get('x-cli-session-name')) ??
    CLI_SESSION_DEFAULT_LABEL
  );
}

export function jsonNoStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export type CliCaller = {
  aiConsentRequired: boolean;
  claims: NonNullable<
    Extract<ReturnType<typeof verifyCliAccessToken>, { ok: true }>['claims']
  >;
  sessionId: string;
  userId: string;
};

/**
 * Authenticates a CLI access token that belongs to a registered session.
 * Sessions issued before registration existed get a 403 telling the user
 * to log in again; they are registered on their next refresh.
 */
export function resolveCliCaller(
  request: Pick<Request, 'headers'>
): { caller: CliCaller; ok: true } | { ok: false; response: NextResponse } {
  const token = getBearerAppCoordinationToken(request);
  const verification = token ? verifyCliAccessToken(token) : null;
  if (!verification?.ok) {
    return {
      ok: false,
      response: jsonNoStore({ error: 'CLI session required' }, { status: 401 }),
    };
  }

  const sessionId = verification.claims.cli_session_id;
  if (!isCliSessionId(sessionId)) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          code: 'CLI_SESSION_UNREGISTERED',
          error: 'Run ttr login again to register this CLI session.',
        },
        { status: 403 }
      ),
    };
  }

  return {
    caller: {
      aiConsentRequired: verification.claims.scopes.includes(
        AI_CONSENT_REQUIRED_SCOPE
      ),
      claims: verification.claims,
      sessionId,
      userId: verification.claims.sub,
    },
    ok: true,
  };
}

/** Current Auth state for a subject; null when Auth cannot be reached. */
export async function readAuthUser(userId: string) {
  try {
    const admin = await createAdminClient({ noCookie: true });
    const result = await admin.auth.admin.getUserById(userId);
    if (result.error) return null;
    return { user: result.data.user ?? null };
  } catch {
    return null;
  }
}
