import { readDriveStorageNamespace } from '@tuturuuu/storage-core/drive-path-policy';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import {
  FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS,
  resolveWorkspaceStorageRouteAuth,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth';
import { getRequestBearerToken } from '@/lib/auth/mobile-client-credential';
import {
  resolveCliDriveSessionAuth,
  stripCookiesIfAuthorizationPresent,
} from './cli-drive-session-auth';
import type { LegacyFinalizeAuth } from './drive-upload-legacy';

const CLI_UPLOAD_RATE_LIMIT = {
  keyPrefix: 'drive:cli:upload',
  maxRequests: 120,
  windowMs: 60_000,
};

export async function resolveWorkspaceDriveUploadAuth(
  request: Request,
  wsId: string,
  auditOp: 'upload_intent' | 'upload_finalized' = 'upload_intent'
) {
  const cliAuth = await resolveCliDriveSessionAuth(request, wsId, {
    auditOp,
    rateLimit: CLI_UPLOAD_RATE_LIMIT,
    requiredOperation: 'upload',
  });
  if (cliAuth.matched) {
    if (!cliAuth.ok) {
      return { ok: false as const, response: cliAuth.response };
    }
    return {
      ok: true as const,
      cliSessionId: cliAuth.cliSessionId,
      context: cliAuth.context,
      isCli: true as const,
      legacyAuth: null,
    };
  }

  const bearer = getBearerAppCoordinationToken(request);
  const { authRequest, hasAuthorization } =
    stripCookiesIfAuthorizationPresent(request);
  const auth = await resolveWorkspaceStorageRouteAuth(authRequest, wsId, {
    appSessionTargets: FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS,
  });
  const legacyAuth: LegacyFinalizeAuth | null = !hasAuthorization
    ? 'web-cookie'
    : !bearer && getRequestBearerToken(authRequest.headers)
      ? 'supabase-bearer'
      : null;
  return {
    ...auth,
    cliSessionId: undefined,
    isCli: false as const,
    legacyAuth,
  };
}

export function isFinanceTransactionStorageNamespace(path: string) {
  const namespace = readDriveStorageNamespace(path);
  return (
    namespace?.root.toLowerCase() === 'finance' &&
    namespace.child?.toLowerCase() === 'transactions'
  );
}
