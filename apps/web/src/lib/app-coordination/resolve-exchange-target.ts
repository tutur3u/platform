import { getAppDomainMap } from '@tuturuuu/utils/internal-domains';
import {
  isUpskiiMeetMutationScope,
  UPSKII_APP_ID,
  UPSKII_LINK_WRITE_SCOPE,
} from '@/lib/integrations/upskii/constants';
import { getAllowedAppTokenScopesWithWorkspaceSession } from './exchange-scopes';
import { verifyExternalAppSecret } from './external-apps';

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
      scopes: getAllowedAppTokenScopesWithWorkspaceSession({
        allowedScopes: verification.app.allowedScopes,
        identitySignInAppId: signIn ? verification.app.id : undefined,
        allowedWorkspaceIds: verification.app.allowedWorkspaceIds,
        requestedScopes,
        workspaceId,
      }).filter(
        (scope) =>
          !isUpskiiMeetMutationScope(scope) ||
          (verification.app.id === UPSKII_APP_ID &&
            verification.app.requirePkce === true &&
            signIn &&
            requestedScopes.includes(UPSKII_LINK_WRITE_SCOPE) &&
            requestedScopes.includes(scope))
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
