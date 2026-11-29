import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  isExactTuturuuuDotComEmail,
  isValidTuturuuuEmail,
} from '@tuturuuu/utils/email/client';
import {
  getPermissions,
  getSecret,
  getSecrets,
  getWorkspaceTier,
} from '@tuturuuu/utils/workspace-helper';
import { connection, NextResponse } from 'next/server';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { withSessionAuth } from '@/lib/api-auth';
import { isFeatureAvailable } from '@/lib/feature-tiers';
import { getAvailableWorkspaceApps } from '@/lib/workspace-app-access';

const headers = { 'Cache-Control': 'private, no-store' };

export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { user }, { wsId }) => {
    await connection();
    const permissions = await getPermissions({ user, wsId });
    if (!permissions) {
      return NextResponse.json(
        { message: 'Workspace access denied' },
        { headers, status: 403 }
      );
    }

    const workspaceId = permissions.wsId;
    const [secrets, tier] = await Promise.all([
      getSecrets({ wsId: workspaceId, forceAdmin: true }),
      getWorkspaceTier(workspaceId, { useAdmin: true }),
    ]);
    if (!secrets) {
      return NextResponse.json(
        { message: 'Workspace app availability unavailable' },
        { headers, status: 503 }
      );
    }

    const hasFlag = (name: string) =>
      getSecret(name, secrets)?.value === 'true';
    const employee = isValidTuturuuuEmail(user.email);

    return NextResponse.json(
      {
        available: getAvailableWorkspaceApps(
          {
            aiOnly: hasFlag('ENABLE_AI_ONLY'),
            canUseMail: isExactTuturuuuDotComEmail(user.email),
            hasPermission: permissions.containsPermission,
            isAiEnabled: hasFlag('ENABLE_AI'),
            isWikiEnabled: hasFlag('ENABLE_WIKI'),
            isSlidesEnabled: hasFlag('ENABLE_SLIDES'),
            isSheetsEnabled: hasFlag('ENABLE_SHEETS'),
            isShortenerEnabled:
              workspaceId === ROOT_WORKSPACE_ID ||
              hasFlag('ENABLE_LINK_SHORTENER'),
          },
          {
            canUseAiTier: employee || isFeatureAvailable('ai_lab', tier),
            canUseChatTier: employee || isFeatureAvailable('chat', tier),
          }
        ),
      },
      { headers }
    );
  },
  { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH }
);
