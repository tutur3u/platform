import {
  createAppSessionUser,
  getAppSessionTokenFromRequest,
} from '@tuturuuu/auth/app-session';
import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

type DevboxUserResolution =
  | {
      ok: true;
      user: SupabaseUser;
    }
  | {
      ok: false;
      response: NextResponse;
    };

async function resolveDevboxRequestUser(
  request: Request
): Promise<DevboxUserResolution> {
  const appSessionToken = getAppSessionTokenFromRequest(request);

  if (appSessionToken) {
    const appSessionVerification = verifyCliAccessToken(appSessionToken);

    if (!appSessionVerification.ok) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { message: 'Unauthorized' },
          { status: 401 }
        ),
      };
    }

    return {
      ok: true as const,
      user: createAppSessionUser(appSessionVerification.claims),
    };
  }

  const supabase = await createClient(request);
  const { user } = await resolveAuthenticatedSessionUser(supabase);

  if (!user) {
    return {
      ok: false as const,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  return {
    ok: true as const,
    user,
  };
}

// Runner access matches the Admin gate for runner trust changes: root
// membership plus a root secrets/roles management permission.
export async function authorizeDevboxRootMember(request: Request) {
  const resolvedUser = await resolveDevboxRequestUser(request);
  if (!resolvedUser.ok) {
    return resolvedUser;
  }

  const permissions = await getPermissions({
    request,
    user: resolvedUser.user,
    wsId: ROOT_WORKSPACE_ID,
  });

  if (
    permissions?.membershipType !== 'MEMBER' ||
    (permissions.withoutPermission('manage_workspace_secrets') &&
      permissions.withoutPermission('manage_workspace_roles'))
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          message:
            'Runner access needs full membership of the root workspace and the permission "Manage workspace secrets" (manage_workspace_secrets) or "Manage workspace roles" (manage_workspace_roles).',
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true as const,
    user: resolvedUser.user,
  };
}
