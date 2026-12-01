import { AI_CONSENT_REQUIRED_SCOPE } from '@tuturuuu/utils/ai-consent-session';
import type { MfaSessionProof } from '@tuturuuu/utils/required-mfa-policy';
import {
  type AppCoordinationTokenClaims,
  createAppCoordinationToken,
  verifyAppCoordinationToken,
} from './app-coordination';
import { APP_SESSION_REFRESH_SCOPE, APP_SESSION_SCOPE } from './app-session';

export const CLI_DRIVE_TARGET_APP = 'drive';
export const CLI_DRIVE_SESSION_MAX_TTL_SECONDS = 15 * 60;
export const CLI_DRIVE_SESSION_DEFAULT_TTL_SECONDS = 5 * 60;

export const CLI_DRIVE_OPERATIONS = ['upload', 'list', 'stat'] as const;
export type CliDriveStorageOperation = (typeof CLI_DRIVE_OPERATIONS)[number];

export const CLI_DRIVE_OPERATION_SCOPES: Record<
  CliDriveStorageOperation,
  string
> = {
  upload: 'drive:storage:upload',
  list: 'drive:storage:list',
  stat: 'drive:storage:stat',
};

const OPERATION_SET: ReadonlySet<string> = new Set(CLI_DRIVE_OPERATIONS);
const DRIVE_SCOPE_SET: ReadonlySet<string> = new Set(
  Object.values(CLI_DRIVE_OPERATION_SCOPES)
);
const ALLOWED_SCOPES: ReadonlySet<string> = new Set([
  ...DRIVE_SCOPE_SET,
  AI_CONSENT_REQUIRED_SCOPE,
]);

export type CliDriveSessionPayload = {
  aiConsentRequired?: boolean;
  cliSessionId?: string;
  email?: string | null;
  expiresInSeconds?: number;
  mfa?: MfaSessionProof;
  operations: readonly CliDriveStorageOperation[];
  /** Unix epoch seconds (`exp`) of the parent CLI access token; clamps output `exp`. */
  parentExpiresAt?: number;
  userId: string;
  workspaceId: string;
};

export type CliDriveSessionVerification =
  | {
      claims: AppCoordinationTokenClaims & { workspace_id: string };
      ok: true;
    }
  | {
      error: string;
      ok: false;
      status: 401 | 403;
    };

export function isCliDriveSessionClaims(claims: {
  origin_app?: string | null;
  scopes?: readonly string[];
  target_app?: string | null;
}) {
  return (
    claims.origin_app === 'cli' &&
    claims.target_app === CLI_DRIVE_TARGET_APP &&
    !claims.scopes?.includes(APP_SESSION_SCOPE)
  );
}

export function createCliDriveSessionToken(
  payload: CliDriveSessionPayload,
  options: {
    now?: Date;
    secret?: string;
  } = {}
) {
  const uniqueOps = [...new Set(payload.operations)];
  if (
    uniqueOps.length === 0 ||
    uniqueOps.some((operation) => !OPERATION_SET.has(operation))
  ) {
    throw new Error('Invalid CLI drive session operations');
  }

  const requestedExpiresInSeconds =
    payload.expiresInSeconds ?? CLI_DRIVE_SESSION_DEFAULT_TTL_SECONDS;
  if (
    !Number.isInteger(requestedExpiresInSeconds) ||
    requestedExpiresInSeconds < 1 ||
    requestedExpiresInSeconds > CLI_DRIVE_SESSION_MAX_TTL_SECONDS
  ) {
    throw new Error(
      `CLI drive session TTL must be between 1 and ${CLI_DRIVE_SESSION_MAX_TTL_SECONDS} seconds`
    );
  }

  let expiresInSeconds = requestedExpiresInSeconds;
  if (payload.parentExpiresAt !== undefined) {
    if (!Number.isFinite(payload.parentExpiresAt)) {
      throw new Error('Invalid parent CLI session expiry');
    }
    const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
    const parentRemainingSeconds =
      Math.floor(payload.parentExpiresAt) - nowSeconds;
    if (parentRemainingSeconds <= 0) {
      throw new Error('Parent CLI session has expired');
    }
    expiresInSeconds = Math.min(
      requestedExpiresInSeconds,
      parentRemainingSeconds
    );
  }

  const scopes = [
    ...uniqueOps.map((operation) => CLI_DRIVE_OPERATION_SCOPES[operation]),
    ...(payload.aiConsentRequired === true ? [AI_CONSENT_REQUIRED_SCOPE] : []),
  ];

  const issued = createAppCoordinationToken(
    {
      cliSessionId: payload.cliSessionId,
      email: payload.email ?? null,
      expiresInSeconds,
      mfa: payload.mfa,
      originApp: 'cli',
      scopes,
      targetApp: CLI_DRIVE_TARGET_APP,
      userId: payload.userId,
      workspaceId: payload.workspaceId,
    },
    options
  );

  return {
    ...issued,
    expiresInSeconds,
    operations: uniqueOps,
    scopes,
    targetApp: CLI_DRIVE_TARGET_APP,
    workspaceId: payload.workspaceId,
  };
}

export function verifyCliDriveSessionToken(
  token: string,
  options: {
    now?: Date;
    requiredOperation: CliDriveStorageOperation;
    secret?: string;
    workspaceId?: string;
  }
): CliDriveSessionVerification {
  const verification = verifyAppCoordinationToken(token, {
    now: options.now,
    secret: options.secret,
  });

  if (!verification.ok) {
    return { ok: false, error: verification.error, status: 401 };
  }

  const { claims } = verification;
  if (
    claims.origin_app !== 'cli' ||
    claims.target_app !== CLI_DRIVE_TARGET_APP
  ) {
    return {
      ok: false,
      error: 'Invalid CLI drive session target',
      status: 401,
    };
  }

  if (
    claims.scopes.includes(APP_SESSION_SCOPE) ||
    claims.scopes.includes(APP_SESSION_REFRESH_SCOPE)
  ) {
    return {
      ok: false,
      error: 'CLI drive session cannot carry broad session scopes',
      status: 401,
    };
  }

  const lifetimeSeconds = claims.exp - claims.iat;
  if (
    lifetimeSeconds <= 0 ||
    lifetimeSeconds > CLI_DRIVE_SESSION_MAX_TTL_SECONDS
  ) {
    return {
      ok: false,
      error: 'CLI drive session TTL exceeds limit',
      status: 401,
    };
  }

  if (!claims.workspace_id) {
    return {
      ok: false,
      error: 'CLI drive session missing workspace scope',
      status: 401,
    };
  }

  const hasOperationScope = claims.scopes.some((scope) =>
    DRIVE_SCOPE_SET.has(scope)
  );
  if (
    !hasOperationScope ||
    claims.scopes.some((scope) => !ALLOWED_SCOPES.has(scope))
  ) {
    return {
      ok: false,
      error: 'Invalid CLI drive session scopes',
      status: 401,
    };
  }

  const requiredScope = CLI_DRIVE_OPERATION_SCOPES[options.requiredOperation];
  if (!claims.scopes.includes(requiredScope)) {
    return { ok: false, error: 'Insufficient token scope', status: 403 };
  }

  if (
    options.workspaceId &&
    claims.workspace_id.toLowerCase() !==
      options.workspaceId.trim().toLowerCase()
  ) {
    return {
      ok: false,
      error: 'Token is not valid for this workspace',
      status: 403,
    };
  }

  return {
    ok: true,
    claims: claims as AppCoordinationTokenClaims & { workspace_id: string },
  };
}
