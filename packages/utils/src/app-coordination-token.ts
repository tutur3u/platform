import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { isMfaSessionProof, type MfaSessionProof } from './required-mfa-policy';
import {
  isSessionAmr,
  isSessionAssuranceLevel,
  type SessionAssuranceLevel,
} from './session-assurance';

const TOKEN_PREFIX = 'ttr_app_';
const TOKEN_ISSUER = 'tuturuuu';
const TOKEN_AUDIENCE = 'tuturuuu-api';
const DEFAULT_EXPIRES_IN_SECONDS = 8 * 60 * 60;
const LOCAL_DEVELOPMENT_SECRET =
  'tuturuuu-local-development-app-coordination-secret';

export type AppAuthenticationEvent = {
  provider: 'google' | 'password' | 'magiclink';
  authenticatedAt: string;
};

export type AppCoordinationTokenClaims = {
  /** Supabase assurance level of the session the token was issued from. */
  aal?: SessionAssuranceLevel;
  amr?: string[];
  aud: typeof TOKEN_AUDIENCE;
  authentication?: AppAuthenticationEvent;
  /** Registered CLI session (`private.cli_sessions.id`) the token belongs to. */
  cli_session_id?: string;
  email: string | null;
  exp: number;
  iat: number;
  iss: typeof TOKEN_ISSUER;
  jti: string;
  mfa?: MfaSessionProof;
  origin_app: string;
  scopes: string[];
  origin_session_id?: string;
  sub: string;
  target_app: string;
  typ: 'app_coordination';
  workspace_id?: string;
};

/**
 * Purpose-bound handoff token type. Only `verifySessionAssuranceTransferToken`
 * accepts it; `verifyAppCoordinationToken` (and every consumer built on it)
 * rejects it, so a transfer can never act as an app session or bearer token.
 */
export const SESSION_ASSURANCE_TRANSFER_TOKEN_TYPE =
  'session_assurance_transfer';

export type SessionAssuranceTransferTokenClaims = Omit<
  AppCoordinationTokenClaims,
  'typ'
> & { typ: typeof SESSION_ASSURANCE_TRANSFER_TOKEN_TYPE };

/**
 * Purpose-bound token for one server-to-server read through an external
 * account link. Only `verifyExternalLinkReadToken` accepts it, so the external
 * app that receives it can never use it as an app session or API bearer.
 */
export const EXTERNAL_LINK_READ_TOKEN_TYPE = 'external_link_read';

export type ExternalLinkReadTokenClaims = Omit<
  AppCoordinationTokenClaims,
  'typ'
> & { typ: typeof EXTERNAL_LINK_READ_TOKEN_TYPE };

const EXTERNAL_SESSION_TRANSFER_TOKEN_TYPE = 'external_session_transfer';

type ExternalSessionTransferTokenClaims = Omit<
  AppCoordinationTokenClaims,
  'typ'
> & { typ: typeof EXTERNAL_SESSION_TRANSFER_TOKEN_TYPE };

type TokenType =
  | AppCoordinationTokenClaims['typ']
  | ExternalLinkReadTokenClaims['typ']
  | ExternalSessionTransferTokenClaims['typ']
  | SessionAssuranceTransferTokenClaims['typ'];
type TokenClaims =
  | AppCoordinationTokenClaims
  | ExternalLinkReadTokenClaims
  | ExternalSessionTransferTokenClaims
  | SessionAssuranceTransferTokenClaims;
type TokenOptions = { now?: Date; secret?: string };

export type AppCoordinationTokenPayload = {
  authentication?: AppAuthenticationEvent;
  aal?: SessionAssuranceLevel;
  amr?: string[];
  cliSessionId?: string;
  email?: string | null;
  expiresInSeconds?: number;
  mfa?: MfaSessionProof;
  originApp?: string;
  originSessionId?: string;
  scopes?: string[];
  targetApp: string;
  userId: string;
  workspaceId?: string;
};

export type AppCoordinationTokenVerification =
  | {
      claims: AppCoordinationTokenClaims;
      ok: true;
    }
  | {
      error: string;
      ok: false;
    };

/** Env names read by the default app-coordination secret chain, in signing order. */
export const APP_COORDINATION_SECRET_ENV_NAMES = [
  'TUTURUUU_APP_COORDINATION_SECRET',
  'APP_COORDINATION_TOKEN_SECRET',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
] as const;

/** Accept-only slot used to stage a new signing secret across deployments. */
export const APP_COORDINATION_NEXT_SECRET_ENV_NAME =
  'APP_COORDINATION_TOKEN_NEXT_SECRET';
/** `next` promotes the accept-only slot to the signer; `current` (default) keeps it accept-only. */
export const APP_COORDINATION_SIGNER_ENV_NAME = 'APP_COORDINATION_TOKEN_SIGNER';
/** `1`/`true` drops the Supabase key fallbacks from the chain in production. */
export const APP_COORDINATION_DISABLE_SUPABASE_FALLBACK_ENV_NAME =
  'APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK';
export const APP_COORDINATION_NEXT_SECRET_MIN_LENGTH = 32;

const SUPABASE_FALLBACK_ENV_NAMES: ReadonlySet<string> = new Set([
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
]);

function readEnvValue(name: string) {
  return process.env[name]?.trim() || undefined;
}

function readNextSecret() {
  const value = readEnvValue(APP_COORDINATION_NEXT_SECRET_ENV_NAME);

  if (
    value !== undefined &&
    value.length < APP_COORDINATION_NEXT_SECRET_MIN_LENGTH
  ) {
    throw new Error(
      `${APP_COORDINATION_NEXT_SECRET_ENV_NAME} must be at least ${APP_COORDINATION_NEXT_SECRET_MIN_LENGTH} characters`
    );
  }

  return value;
}

function readSignerSelection(): 'current' | 'next' {
  const value = readEnvValue(APP_COORDINATION_SIGNER_ENV_NAME)?.toLowerCase();

  if (value === undefined || value === 'current') return 'current';
  if (value === 'next') return 'next';

  throw new Error(
    `${APP_COORDINATION_SIGNER_ENV_NAME} must be "current" or "next"`
  );
}

function readSupabaseFallbackDisabled() {
  const value = readEnvValue(
    APP_COORDINATION_DISABLE_SUPABASE_FALLBACK_ENV_NAME
  )?.toLowerCase();

  if (value === undefined || value === '0' || value === 'false') return false;
  if (value !== '1' && value !== 'true') {
    throw new Error(
      `${APP_COORDINATION_DISABLE_SUPABASE_FALLBACK_ENV_NAME} must be "1" or "true" when set`
    );
  }

  // Local development and tests keep resolving the Supabase keys.
  return process.env.NODE_ENV === 'production';
}

type ServerTokenSecretOptions = {
  /** Used only outside production when no secret resolves. */
  localDevelopmentSecret?: string;
  /** Error message when no secret resolves in production. */
  missingMessage?: string;
};

/**
 * Resolves an ordered, de-duplicated secret list for a server token from the
 * given env names. The first entry signs; every entry is accepted when
 * verifying. On top of the named chain:
 *
 * - `APP_COORDINATION_TOKEN_NEXT_SECRET` is accepted but appended last, so it
 *   never signs while the chain has a value.
 * - `APP_COORDINATION_TOKEN_SIGNER=next` moves that slot first (the signer)
 *   and keeps the chain accepted so older tokens still verify. Selecting it
 *   without a slot value throws instead of signing with the old secret.
 * - `APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK=1` removes the
 *   `SUPABASE_*` names in production; an empty list then throws.
 *
 * With none of those names set the result is the named chain unchanged.
 */
export function resolveServerTokenSecrets(
  envNames: readonly string[],
  options: ServerTokenSecretOptions = {}
) {
  const nextSecret = readNextSecret();
  const signer = readSignerSelection();
  const fallbackDisabled = readSupabaseFallbackDisabled();

  if (signer === 'next' && nextSecret === undefined) {
    throw new Error(
      `${APP_COORDINATION_SIGNER_ENV_NAME}=next requires ${APP_COORDINATION_NEXT_SECRET_ENV_NAME}`
    );
  }

  const chain = envNames
    .filter(
      (name) => !(fallbackDisabled && SUPABASE_FALLBACK_ENV_NAMES.has(name))
    )
    .map(readEnvValue)
    .filter((value): value is string => value !== undefined);
  const ordered =
    nextSecret === undefined
      ? chain
      : signer === 'next'
        ? [nextSecret, ...chain]
        : [...chain, nextSecret];
  const secrets = [...new Set(ordered)];

  if (secrets.length === 0 && process.env.NODE_ENV !== 'production') {
    return [options.localDevelopmentSecret ?? LOCAL_DEVELOPMENT_SECRET];
  }

  if (secrets.length === 0) {
    const message =
      options.missingMessage ??
      'Missing TUTURUUU_APP_COORDINATION_SECRET or SUPABASE_SECRET_KEY';

    throw new Error(
      fallbackDisabled
        ? `${message} (${APP_COORDINATION_DISABLE_SUPABASE_FALLBACK_ENV_NAME} removed the Supabase key fallbacks)`
        : message
    );
  }

  return secrets;
}

export function resolveExplicitSecret(
  explicitSecret: string,
  options: ServerTokenSecretOptions = {}
) {
  const secret = explicitSecret.trim();

  if (secret) return [secret];
  if (process.env.NODE_ENV !== 'production') {
    return [options.localDevelopmentSecret ?? LOCAL_DEVELOPMENT_SECRET];
  }

  throw new Error(
    options.missingMessage ??
      'Missing TUTURUUU_APP_COORDINATION_SECRET or SUPABASE_SECRET_KEY'
  );
}

function getSecretCandidates(explicitSecret?: string) {
  if (!explicitSecret) {
    return resolveServerTokenSecrets(APP_COORDINATION_SECRET_ENV_NAMES);
  }

  // An explicit secret (tests, injected callers) bypasses the env chain.
  return resolveExplicitSecret(explicitSecret);
}

/**
 * Server signing secrets shared with other short-lived, purpose-bound tokens.
 * The first entry signs; every entry is accepted for verification.
 */
export function getServerTokenSecretCandidates(explicitSecret?: string) {
  return getSecretCandidates(explicitSecret);
}

function getSigningSecret(explicitSecret?: string) {
  return getSecretCandidates(explicitSecret)[0]!;
}

function getVerificationSecrets(explicitSecret?: string) {
  return getSecretCandidates(explicitSecret);
}

function encodeBase64Url(value: string | Buffer) {
  return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function signContent(content: string, secret: string) {
  return createHmac('sha256', secret).update(content).digest('base64url');
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function isTokenWorkspaceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
  );
}

function isClaims(value: unknown, typ: TokenType): value is TokenClaims {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const claims = value as Partial<TokenClaims>;

  return (
    (claims.mfa === undefined || isMfaSessionProof(claims.mfa)) &&
    (claims.aal === undefined || isSessionAssuranceLevel(claims.aal)) &&
    (claims.amr === undefined ||
      (claims.aal !== undefined && isSessionAmr(claims.amr))) &&
    (claims.authentication === undefined ||
      (claims.authentication !== null &&
        typeof claims.authentication === 'object' &&
        ['google', 'password', 'magiclink'].includes(
          claims.authentication.provider
        ) &&
        typeof claims.authentication.authenticatedAt === 'string' &&
        Number.isFinite(Date.parse(claims.authentication.authenticatedAt)))) &&
    claims.typ === typ &&
    claims.iss === TOKEN_ISSUER &&
    claims.aud === TOKEN_AUDIENCE &&
    typeof claims.sub === 'string' &&
    typeof claims.target_app === 'string' &&
    typeof claims.origin_app === 'string' &&
    (claims.origin_session_id === undefined ||
      isTokenWorkspaceId(claims.origin_session_id)) &&
    (claims.cli_session_id === undefined ||
      isTokenWorkspaceId(claims.cli_session_id)) &&
    typeof claims.iat === 'number' &&
    typeof claims.exp === 'number' &&
    typeof claims.jti === 'string' &&
    Array.isArray(claims.scopes) &&
    (claims.workspace_id === undefined ||
      isTokenWorkspaceId(claims.workspace_id))
  );
}

export function isAppCoordinationToken(token: string | null | undefined) {
  return Boolean(token?.startsWith(TOKEN_PREFIX));
}

export function getBearerAppCoordinationToken(
  request: Pick<Request, 'headers'>
) {
  const authorization =
    request.headers.get('authorization') ??
    request.headers.get('Authorization');

  if (!authorization?.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  const token = authorization.slice(7).trim();

  return isAppCoordinationToken(token) ? token : null;
}

export function createAppCoordinationToken(
  payload: AppCoordinationTokenPayload,
  options: TokenOptions = {}
) {
  return signToken(payload, 'app_coordination', options) as {
    claims: AppCoordinationTokenClaims;
    expiresAt: string;
    token: string;
  };
}

/** Only `session-assurance-transfer.ts` may mint assurance transfers. */
export function createSessionAssuranceTransferToken(
  payload: AppCoordinationTokenPayload,
  options: TokenOptions = {}
) {
  return signToken(payload, SESSION_ASSURANCE_TRANSFER_TOKEN_TYPE, options);
}

/** Only the external account link read path may mint link read tokens. */
export function createExternalLinkReadToken(
  payload: AppCoordinationTokenPayload,
  options: TokenOptions = {}
) {
  return signToken(payload, EXTERNAL_LINK_READ_TOKEN_TYPE, options) as {
    claims: ExternalLinkReadTokenClaims;
    expiresAt: string;
    token: string;
  };
}

export function verifyExternalLinkReadToken(
  token: string,
  options: TokenOptions = {}
):
  | { claims: ExternalLinkReadTokenClaims; ok: true }
  | { error: string; ok: false } {
  return verifyToken(token, EXTERNAL_LINK_READ_TOKEN_TYPE, options) as
    | { claims: ExternalLinkReadTokenClaims; ok: true }
    | { error: string; ok: false };
}

export function createExternalSessionTransferToken(
  payload: AppCoordinationTokenPayload,
  options: TokenOptions = {}
) {
  return signToken(payload, EXTERNAL_SESSION_TRANSFER_TOKEN_TYPE, options);
}

export function verifyExternalSessionTransferToken(
  token: string,
  options: TokenOptions = {}
):
  | { claims: ExternalSessionTransferTokenClaims; ok: true }
  | { error: string; ok: false } {
  return verifyToken(token, EXTERNAL_SESSION_TRANSFER_TOKEN_TYPE, options) as
    | { claims: ExternalSessionTransferTokenClaims; ok: true }
    | { error: string; ok: false };
}

function signToken(
  payload: AppCoordinationTokenPayload,
  typ: TokenType,
  options: TokenOptions
) {
  if (payload.mfa !== undefined && !isMfaSessionProof(payload.mfa)) {
    throw new Error('Invalid MFA session proof');
  }
  if (
    (payload.aal !== undefined && !isSessionAssuranceLevel(payload.aal)) ||
    (payload.amr !== undefined &&
      (payload.aal === undefined || !isSessionAmr(payload.amr)))
  ) {
    throw new Error('Invalid session assurance');
  }
  if (
    payload.workspaceId !== undefined &&
    !isTokenWorkspaceId(payload.workspaceId)
  )
    throw new Error('Invalid token workspace ID');
  if (
    payload.originSessionId !== undefined &&
    !isTokenWorkspaceId(payload.originSessionId)
  )
    throw new Error('Invalid originating session ID');
  if (
    payload.cliSessionId !== undefined &&
    !isTokenWorkspaceId(payload.cliSessionId)
  )
    throw new Error('Invalid CLI session ID');
  const secret = getSigningSecret(options.secret);
  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const expiresInSeconds =
    payload.expiresInSeconds ?? DEFAULT_EXPIRES_IN_SECONDS;
  const header = {
    alg: 'HS256',
    typ: 'JWT',
  };
  const claims: TokenClaims = {
    ...(payload.aal ? { aal: payload.aal } : {}),
    ...(payload.aal && payload.amr?.length ? { amr: payload.amr } : {}),
    aud: TOKEN_AUDIENCE,
    ...(payload.authentication
      ? { authentication: payload.authentication }
      : {}),
    ...(payload.cliSessionId ? { cli_session_id: payload.cliSessionId } : {}),
    email: payload.email ?? null,
    exp: nowSeconds + expiresInSeconds,
    iat: nowSeconds,
    iss: TOKEN_ISSUER,
    jti: randomUUID(),
    ...(payload.mfa ? { mfa: payload.mfa } : {}),
    origin_app: payload.originApp ?? 'web',
    ...(payload.originSessionId
      ? { origin_session_id: payload.originSessionId }
      : {}),
    scopes: payload.scopes ?? [],
    sub: payload.userId,
    target_app: payload.targetApp,
    typ,
    ...(payload.workspaceId ? { workspace_id: payload.workspaceId } : {}),
  } as TokenClaims;
  const unsigned = `${encodeBase64Url(JSON.stringify(header))}.${encodeBase64Url(
    JSON.stringify(claims)
  )}`;
  const signature = signContent(unsigned, secret);

  return {
    claims,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    token: `${TOKEN_PREFIX}${unsigned}.${signature}`,
  };
}

export function verifyAppCoordinationToken(
  token: string,
  options: TokenOptions = {}
): AppCoordinationTokenVerification {
  return verifyToken(
    token,
    'app_coordination',
    options
  ) as AppCoordinationTokenVerification;
}

/** Only `session-assurance-transfer.ts` may accept assurance transfers. */
export function verifySessionAssuranceTransferToken(
  token: string,
  options: TokenOptions = {}
):
  | { claims: SessionAssuranceTransferTokenClaims; ok: true }
  | { error: string; ok: false } {
  return verifyToken(token, SESSION_ASSURANCE_TRANSFER_TOKEN_TYPE, options) as
    | { claims: SessionAssuranceTransferTokenClaims; ok: true }
    | { error: string; ok: false };
}

function verifyToken(
  token: string,
  typ: TokenType,
  options: TokenOptions
): { claims: TokenClaims; ok: true } | { error: string; ok: false } {
  if (!isAppCoordinationToken(token)) {
    return { error: 'Invalid token type', ok: false };
  }

  const withoutPrefix = token.slice(TOKEN_PREFIX.length);
  const parts = withoutPrefix.split('.');

  if (parts.length !== 3) {
    return { error: 'Invalid token format', ok: false };
  }

  const [encodedHeader, encodedPayload, signature] = parts;

  if (!encodedHeader || !encodedPayload || !signature) {
    return { error: 'Invalid token format', ok: false };
  }

  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const signatureBuffer = Buffer.from(signature);
  const signatureMatches = getVerificationSecrets(options.secret).some(
    (secret) => {
      const expectedSignature = signContent(unsigned, secret);
      const expectedSignatureBuffer = Buffer.from(expectedSignature);

      return (
        signatureBuffer.length === expectedSignatureBuffer.length &&
        timingSafeEqual(signatureBuffer, expectedSignatureBuffer)
      );
    }
  );

  if (!signatureMatches) {
    return { error: 'Invalid token signature', ok: false };
  }

  const claims = safeJsonParse(decodeBase64Url(encodedPayload));

  if (!isClaims(claims, typ)) {
    return { error: 'Invalid token claims', ok: false };
  }

  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);

  if (claims.exp <= nowSeconds) {
    return { error: 'Token expired', ok: false };
  }

  return {
    claims,
    ok: true,
  };
}
