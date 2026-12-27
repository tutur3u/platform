import {
  resolveWebHiveAccess,
  type WebHiveAccessResolution,
} from '@tuturuuu/auth/hive-access';
import { resolveSatellitePageActor } from '@tuturuuu/satellite/workspace-access';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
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
  const actor = await resolveSatellitePageActor('hive');
  if (!actor) {
    return null;
  }
  const { user } = actor;
  const workspace = await getWorkspace(id, { useAdmin: true, user });
  if (!workspace) return null;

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
