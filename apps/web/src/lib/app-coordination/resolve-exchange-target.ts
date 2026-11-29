import { getAppDomainMap } from '@tuturuuu/utils/internal-domains';
import { getAllowedAppTokenScopesWithWorkspaceSession } from './exchange-scopes';
import { verifyExternalAppSecret } from './external-apps';
import { filterUpskiiMeetExchangeScopes } from './link-only-scopes';

function isConfiguredApp(targetApp: string) {
  return getAppDomainMap().some((domain) => domain.name === targetApp);
}

export async function resolveExchangeTarget({
  appId,
  appSecret,
  requestedScopes,
  signIn,
  targetApp,
  workspaceId,
}: {
  appId?: string;
  appSecret?: string;
  requestedScopes: string[];
  signIn: boolean;
  targetApp?: string;
  workspaceId?: string;
}) {
  const target = targetApp ?? appId;

  if (!target || target.trim().toLowerCase() === 'worlds') {
    return {
      error: 'Missing app coordination target',
      status: 400,
    } as const;
  }

  if (appId) {
    if (targetApp && targetApp !== appId) {
      return {
        error: 'App credential target mismatch',
        status: 400,
      } as const;
    }

    if (!appSecret) {
      return {
        error: 'Missing app secret',
        status: 401,
      } as const;
    }

    const verification = await verifyExternalAppSecret({ appId, appSecret });

    if (!verification.ok) {
      return {
        error: verification.error,
        status: 401,
      } as const;
    }

    return {
      allowedWorkspaceIds: verification.app.allowedWorkspaceIds,
      app: verification.app,
      maxBearerTtlSeconds: verification.app.maxBearerTtlSeconds,
      requirePkce: verification.app.requirePkce === true,
      scopes: filterUpskiiMeetExchangeScopes(
        getAllowedAppTokenScopesWithWorkspaceSession({
          allowedScopes: verification.app.allowedScopes,
          identitySignInAppId: signIn ? verification.app.id : undefined,
          allowedWorkspaceIds: verification.app.allowedWorkspaceIds,
          requestedScopes,
          workspaceId,
        }),
        requestedScopes,
        verification.app,
        signIn
      ),
      targetApp: verification.app.id,
    } as const;
  }

  if (!isConfiguredApp(target)) {
    return {
      error: 'Unknown app coordination target',
      status: 400,
    } as const;
  }

  return {
    error: 'Missing app credentials',
    status: 401,
  } as const;
}
