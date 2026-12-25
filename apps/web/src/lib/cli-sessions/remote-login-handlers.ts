import {
  CLI_REMOTE_ACCESS_TTL_SECONDS,
  createCliAppSession,
  createCliSessionResponseBody,
  verifyCliRefreshToken,
} from '@tuturuuu/auth/cli-session';
import { getConfirmedAuthEmail } from '@tuturuuu/supabase/next/user';
import {
  isMfaSessionProof,
  readRequiredMfaPolicy,
  satisfiesRequiredMfaPolicy,
} from '@tuturuuu/utils/required-mfa-policy';
import { z } from 'zod';
import { checkAppSessionEnd } from '@/lib/auth/app-session-end';
import {
  CLI_REMOTE_HOST_PATTERN,
  CLI_REMOTE_LOGIN_MAX_TTL_SECONDS,
  CLI_REMOTE_LOGIN_MIN_TTL_SECONDS,
  createRemoteLoginToken,
  hashRemoteLoginToken,
  isRemoteLoginToken,
  jsonNoStore,
  normalizeCliSessionLabel,
  readAuthUser,
  resolveCliCaller,
} from './remote-token';
import type { CliSessionStore } from './store';

type AuthUserReader = typeof readAuthUser;
type CliSessionPolicy = {
  cliAccessTtlSeconds: number;
  cliRefreshTtlSeconds: number;
};

export type RemoteLoginDeps = {
  checkSessionEnd?: typeof checkAppSessionEnd;
  createToken?: () => string;
  readAuthUser?: AuthUserReader;
  resolvePolicy: () => Promise<CliSessionPolicy>;
  store: CliSessionStore;
};

const mintSchema = z
  .object({
    host: z.string().regex(CLI_REMOTE_HOST_PATTERN),
    label: z.string(),
    refreshToken: z.string().min(1).max(4096),
    scopes: z
      .array(z.string().regex(/^[a-z][a-z0-9:_-]{0,63}$/u))
      .min(1)
      .max(16)
      .optional(),
    ttlSeconds: z
      .number()
      .int()
      .min(CLI_REMOTE_LOGIN_MIN_TTL_SECONDS)
      .max(CLI_REMOTE_LOGIN_MAX_TTL_SECONDS)
      .optional(),
  })
  .strict();

const exchangeSchema = z.object({ token: z.string().max(256) }).strict();

const MINT_DENIALS = {
  chaining_denied: {
    code: 'CLI_REMOTE_CHAINING_DENIED',
    error: 'A remotely minted session cannot start another remote login.',
    status: 403,
  },
  minter_inactive: {
    code: 'CLI_SESSION_INACTIVE',
    error: 'This CLI session is no longer active. Run ttr login again.',
    status: 401,
  },
  rate_limited: {
    code: 'CLI_REMOTE_RATE_LIMITED',
    error: 'Remote login limit reached (5 per hour). Try again later.',
    status: 429,
  },
  scope_escalation: {
    code: 'CLI_REMOTE_SCOPE_ESCALATION',
    error: 'A remote session cannot hold scopes this session lacks.',
    status: 403,
  },
} as const;

/**
 * Mints a single-use remote login token for an interactive CLI session.
 * The caller proves the whole session: its access token authenticates the
 * request and its refresh token, which never leaves the CLI otherwise, must
 * belong to the same registered session.
 */
export async function handleRemoteTokenMint(
  request: Request,
  deps: RemoteLoginDeps
) {
  const resolved = resolveCliCaller(request);
  if (!resolved.ok) return resolved.response;
  const { caller } = resolved;

  const parsed = mintSchema.safeParse(await request.json().catch(() => null));
  const label = parsed.success
    ? normalizeCliSessionLabel(parsed.data.label)
    : null;
  if (!parsed.success || !label) {
    return jsonNoStore({ error: 'Invalid request body' }, { status: 400 });
  }

  const proof = verifyCliRefreshToken(parsed.data.refreshToken);
  if (
    !proof.ok ||
    proof.claims.sub !== caller.userId ||
    proof.claims.cli_session_id !== caller.sessionId
  ) {
    return jsonNoStore(
      { error: 'CLI session proof does not match' },
      { status: 401 }
    );
  }

  // A login that registered after the account ended its sessions has an active
  // row, so the registry alone would let it start a login that outlives it.
  const endCheck = await (deps.checkSessionEnd ?? checkAppSessionEnd)({
    issuedAt: proof.claims.iat,
    userId: caller.userId,
  });
  if (endCheck === 'unavailable') {
    return jsonNoStore(
      { error: 'Remote login temporarily unavailable' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }
  if (endCheck === 'ended') {
    const denial = MINT_DENIALS.minter_inactive;
    return jsonNoStore(
      { code: denial.code, error: denial.error },
      { status: denial.status }
    );
  }

  const auth = await (deps.readAuthUser ?? readAuthUser)(caller.userId);
  if (!auth) {
    return jsonNoStore(
      { error: 'Unable to verify account identity' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }
  if (!auth.user || auth.user.id !== caller.userId) {
    return jsonNoStore({ error: 'CLI session required' }, { status: 401 });
  }
  if (
    !satisfiesRequiredMfaPolicy(
      readRequiredMfaPolicy(auth.user.app_metadata),
      caller.claims.mfa ?? null
    )
  ) {
    return jsonNoStore(
      { code: 'MFA_REQUIRED', error: 'MFA verification required' },
      { status: 403 }
    );
  }

  const token = (deps.createToken ?? createRemoteLoginToken)();
  let result: Awaited<ReturnType<CliSessionStore['mintRemoteToken']>>;
  try {
    result = await deps.store.mintRemoteToken({
      aiConsentRequired: caller.aiConsentRequired,
      label,
      mfa: caller.claims.mfa ?? null,
      minterSessionId: caller.sessionId,
      scopes: parsed.data.scopes ?? null,
      targetHost: parsed.data.host,
      tokenHash: hashRemoteLoginToken(token),
      ttlSeconds: parsed.data.ttlSeconds ?? CLI_REMOTE_LOGIN_MAX_TTL_SECONDS,
      userId: caller.userId,
    });
  } catch {
    console.error('CLI remote login mint unavailable', {
      minterSessionId: caller.sessionId,
    });
    return jsonNoStore(
      { error: 'Remote login temporarily unavailable' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }

  if (result.status !== 'minted' || !result.expiresAt) {
    const denial =
      result.status === 'minted'
        ? MINT_DENIALS.minter_inactive
        : MINT_DENIALS[result.status];
    console.warn('CLI remote login mint refused', {
      minterSessionId: caller.sessionId,
      outcome: result.status,
      targetHost: parsed.data.host,
    });
    return jsonNoStore(
      { code: denial.code, error: denial.error },
      {
        headers: denial.status === 429 ? { 'Retry-After': '3600' } : undefined,
        status: denial.status,
      }
    );
  }

  return jsonNoStore({
    expiresAt: result.expiresAt,
    host: parsed.data.host,
    label,
    token,
  });
}

/**
 * Exchanges a remote login token for a fresh session of its own. The token
 * is consumed atomically; its access tokens live at most
 * `CLI_REMOTE_ACCESS_TTL_SECONDS` so a revoked remote session ends quickly.
 */
export async function handleRemoteTokenExchange(
  request: Request,
  deps: RemoteLoginDeps
) {
  const parsed = exchangeSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success || !isRemoteLoginToken(parsed.data.token)) {
    return jsonNoStore(
      { code: 'REMOTE_LOGIN_INVALID', error: 'Invalid remote login token' },
      { status: 401 }
    );
  }

  const policy = await deps.resolvePolicy();
  let result: Awaited<ReturnType<CliSessionStore['exchangeRemoteToken']>>;
  try {
    result = await deps.store.exchangeRemoteToken({
      refreshTtlSeconds: policy.cliRefreshTtlSeconds,
      tokenHash: hashRemoteLoginToken(parsed.data.token),
    });
  } catch {
    console.error('CLI remote login exchange unavailable');
    return jsonNoStore(
      { error: 'Remote login temporarily unavailable' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }

  if (result.status !== 'exchanged') {
    console.warn('CLI remote login exchange refused', {
      outcome: result.status,
    });
    return result.status === 'replayed'
      ? jsonNoStore(
          {
            code: 'REMOTE_LOGIN_REPLAYED',
            error: 'This remote login token was already used.',
          },
          { status: 409 }
        )
      : jsonNoStore(
          {
            code:
              result.status === 'expired'
                ? 'REMOTE_LOGIN_EXPIRED'
                : 'REMOTE_LOGIN_INVALID',
            error: 'Invalid or expired remote login token',
          },
          { status: 401 }
        );
  }

  const mfa = isMfaSessionProof(result.mfa) ? result.mfa : null;
  const auth = await (deps.readAuthUser ?? readAuthUser)(result.userId);
  const rejection = !auth
    ? jsonNoStore(
        { error: 'Unable to verify account identity' },
        { headers: { 'Retry-After': '30' }, status: 503 }
      )
    : !auth.user || auth.user.id !== result.userId
      ? jsonNoStore(
          { error: 'Invalid or expired remote login token' },
          { status: 401 }
        )
      : !satisfiesRequiredMfaPolicy(
            readRequiredMfaPolicy(auth.user.app_metadata),
            mfa
          )
        ? jsonNoStore(
            { code: 'MFA_REQUIRED', error: 'MFA verification required' },
            { status: 403 }
          )
        : null;

  if (rejection || !auth?.user) {
    // The routine already created the session; end it before refusing.
    await deps.store
      .revoke({
        actorSessionId: null,
        sessionId: result.sessionId,
        userId: result.userId,
      })
      .catch(() => {
        console.error('CLI remote session revoke after rejection failed', {
          sessionId: result.sessionId,
        });
      });
    return (
      rejection ??
      jsonNoStore({ error: 'Invalid remote login token' }, { status: 401 })
    );
  }

  const email = getConfirmedAuthEmail(auth.user);
  const session = createCliAppSession({
    accessExpiresInSeconds: Math.min(
      policy.cliAccessTtlSeconds,
      CLI_REMOTE_ACCESS_TTL_SECONDS
    ),
    aiConsentRequired: result.aiConsentRequired,
    cliSessionId: result.sessionId,
    email,
    mfa: mfa ?? undefined,
    refreshExpiresInSeconds: policy.cliRefreshTtlSeconds,
    userId: result.userId,
  });

  return jsonNoStore({
    ...createCliSessionResponseBody(session),
    email,
    label: result.label,
    userId: result.userId,
  });
}
