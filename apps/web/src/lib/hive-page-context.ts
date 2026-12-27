import {
  resolveWebHiveAccess,
  type WebHiveAccessResolution,
} from '@tuturuuu/auth/hive-access';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';

export { resolveWebHiveAccess, type WebHiveAccessResolution };

export type WebHiveWorkspace = NonNullable<
  Awaited<ReturnType<typeof getWorkspace>>
>;

export interface WebHiveAccess {
  isAdmin: boolean;
  isMember: boolean;
  user: {
    email?: string | null;
    id: string;
  };
}

export interface WebHivePageContext {
  access: WebHiveAccess | null;
  user: {
    email?: string | null;
    id: string;
  };
  workspace: WebHiveWorkspace;
  wsId: string;
}

export async function getWebHivePageContext(
  id: string
): Promise<WebHivePageContext | null> {
  const supabase = await createClient();
  const { user } = await resolveAuthenticatedSessionUser(supabase);

  if (!user?.id) {
    return null;
  }

  const workspace = await getWorkspace(id);

  if (!workspace) {
    return null;
  }

  const sbAdmin = await createAdminClient({ noCookie: true });
  const accessResult = await resolveWebHiveAccess({
    userId: user.id,
    sbAdmin,
  });

  if ('error' in accessResult) {
    return null;
  }

  const access = {
    isAdmin: accessResult.isAdmin,
    isMember: accessResult.isMember,
    user,
  };

  return {
    access: accessResult.hasAccess ? access : null,
    user,
    workspace,
    wsId: workspace.id,
  };
}
