import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { type NextRequest, NextResponse } from 'next/server';
import {
  getAppSessionTokenFromRequest,
  verifyAppSessionToken,
} from './app-session';

export type WebHiveAccessResolution =
  | {
      error: true;
    }
  | {
      hasAccess: boolean;
      isAdmin: boolean;
      isMember: boolean;
    };

export type HiveAccess = {
  isAdmin: boolean;
  isMember: boolean;
  sbAdmin: TypedSupabaseClient;
  user: {
    email?: string | null;
    id: string;
  };
};

export async function resolveWebHiveAccess({
  userId,
  sbAdmin,
}: {
  userId: string;
  sbAdmin: TypedSupabaseClient;
}): Promise<WebHiveAccessResolution> {
  const [
    { data: member, error: memberError },
    { data: role, error: roleError },
  ] = await Promise.all([
    sbAdmin
      .from('hive_members')
      .select('enabled')
      .eq('user_id', userId)
      .maybeSingle(),
    sbAdmin
      .from('platform_user_roles')
      .select('enabled, allow_role_management')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (memberError || roleError) {
    return { error: true };
  }

  const isAdmin = !!role?.enabled && !!role.allow_role_management;
  const isMember = !!member?.enabled;

  return {
    isAdmin,
    isMember,
    hasAccess: isAdmin || isMember,
  };
}

export async function resolveHiveRequestUser(request: NextRequest) {
  const appSessionToken = getAppSessionTokenFromRequest(request);

  if (appSessionToken) {
    const verification = verifyAppSessionToken(appSessionToken, {
      targetApp: 'hive',
    });

    if (!verification.ok) {
      return {
        error: new Error(verification.error),
        user: null,
      };
    }

    return {
      error: null,
      user: {
        email: verification.claims.email ?? null,
        id: verification.claims.sub,
      },
    };
  }

  const supabase = await createClient(request);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  return {
    error,
    user: user?.id
      ? {
          email: user.email ?? null,
          id: user.id,
        }
      : null,
  };
}

export async function requireHiveAccess(request: NextRequest) {
  const { error, user } = await resolveHiveRequestUser(request);

  if (error || !user?.id) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const sbAdmin = await createAdminClient({ noCookie: true });
  const accessResult = await resolveWebHiveAccess({
    sbAdmin,
    userId: user.id,
  });

  if ('error' in accessResult) {
    console.error('Failed to resolve Hive access', {
      userId: user.id,
    });
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Failed to resolve Hive access' },
        { status: 500 }
      ),
    };
  }

  const access: HiveAccess = {
    isAdmin: accessResult.isAdmin,
    isMember: accessResult.isMember,
    sbAdmin,
    user,
  };

  if (!(access.isAdmin || access.isMember)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Hive access required' },
        { status: 403 }
      ),
    };
  }

  return {
    access,
    ok: true as const,
  };
}

export async function requireHiveAdmin(request: NextRequest) {
  const result = await requireHiveAccess(request);

  if (!result.ok) {
    return result;
  }

  if (!result.access.isAdmin) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Hive admin access required' },
        { status: 403 }
      ),
    };
  }

  return result;
}
