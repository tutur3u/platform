import { resolveWorkspaceId } from '@tuturuuu/utils/constants';
import type { NavLink } from '@/components/navigation';

type CommandNavigationUser = {
  email?: string;
  id: string;
};

/**
 * Access-checked Workspace destinations exposed in the command palette (Cmd+K).
 */
export async function WorkspaceCommandNavigationLinks({
  wsId,
  personalOrWsId,
  isPersonal,
  user,
}: {
  wsId: string;
  personalOrWsId: string;
  isPersonal: boolean;
  user?: CommandNavigationUser | null;
}): Promise<NavLink[]> {
  if (!user?.id) return [];

  const resolvedWorkspaceId = resolveWorkspaceId(wsId);
  const [{ getTranslations }, { getPermissions, getSecret, getSecrets }] =
    await Promise.all([
      import('next-intl/server'),
      import('@tuturuuu/utils/workspace-helper'),
    ]);

  const [t, secrets, workspacePermissions] = await Promise.all([
    getTranslations(),
    getSecrets({ wsId: resolvedWorkspaceId, forceAdmin: true }),
    getPermissions({ user, wsId: resolvedWorkspaceId }),
  ]);

  if (!secrets || !workspacePermissions) return [];

  const isAiOnly = getSecret('ENABLE_AI_ONLY', secrets)?.value === 'true';
  const canManageDocuments =
    !isAiOnly && !workspacePermissions.withoutPermission('manage_documents');

  const links: NavLink[] = [
    {
      id: 'dashboard',
      title: t('common.dashboard'),
      href: `/${personalOrWsId}`,
    },
  ];

  if (!isPersonal) {
    links.push({
      id: 'mira',
      title: t('command_launcher.app_names.rewise'),
      href: '/personal',
      aliases: [`/${personalOrWsId}/mira`],
    });
  }

  if (canManageDocuments) {
    links.push({
      id: 'notes',
      title: t('sidebar_tabs.notes'),
      href: `/${personalOrWsId}/notes`,
    });
  }

  return links;
}
