import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import type { NavLink } from '@/components/navigation';

type CommandNavigationUser = {
  email?: string;
  id: string;
};

async function resolveEdufestCommandAccess({
  isMailUser,
  resolvedWorkspaceId,
}: {
  isMailUser: boolean;
  resolvedWorkspaceId: string;
}) {
  if (!isMailUser || resolvedWorkspaceId !== ROOT_WORKSPACE_ID) return false;
  const { resolveEdufestStaffAccess } =
    await import('@/lib/edufest-2026/staff-access');
  return (await resolveEdufestStaffAccess(resolvedWorkspaceId)).ok;
}

/**
 * Access-checked platform destinations exposed in the command palette (Cmd+K).
 * Keeps platform-hosted tools (Notes, Personal journal, Link shortener, Worlds
 * editor, and staff consoles) reachable after removing per-app sections from
 * the main dashboard sidebar.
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

  const hasSecret = (name: string, value: string) =>
    getSecret(name, secrets)?.value === value;
  const isAiOnly = hasSecret('ENABLE_AI_ONLY', 'true');
  const isMailUser = isExactTuturuuuDotComEmail(user.email);
  const { withoutPermission } = workspacePermissions;

  const [feedbackStaff, edufestStaff] = await Promise.all([
    isMailUser
      ? import('@/lib/product-feedback-staff').then(
          ({ getFeedbackStaffIdentity }) => getFeedbackStaffIdentity()
        )
      : Promise.resolve(null),
    resolveEdufestCommandAccess({ isMailUser, resolvedWorkspaceId }),
  ]);

  const canManageDocuments =
    !isAiOnly && !withoutPermission('manage_documents');
  const canUseShortener =
    resolvedWorkspaceId === ROOT_WORKSPACE_ID ||
    hasSecret('ENABLE_LINK_SHORTENER', 'true');
  const canEditWorlds =
    !isAiOnly && !withoutPermission('manage_workspace_settings');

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
    if (isPersonal) {
      links.push({
        id: 'personal-journal',
        title: t('personal_journal.title'),
        href: `/${personalOrWsId}/personal-journal`,
      });
    }
  }

  if (canUseShortener) {
    links.push({
      id: 'link_shortener',
      title: t('command_launcher.app_names.shortener'),
      href: `/${personalOrWsId}/link-shortener`,
    });
  }

  if (canEditWorlds) {
    links.push({
      id: 'worlds',
      title: t('worlds.editor.title'),
      href: `/${personalOrWsId}/worlds`,
      aliases: [`/${wsId}/worlds`],
    });
  }

  if (feedbackStaff) {
    links.push(
      {
        id: 'product-feedback',
        title: t('product-feedback.title'),
        href: `/${personalOrWsId}/feedback`,
      },
      {
        id: 'chat-reports',
        title: t('chat-reports.title'),
        href: `/${personalOrWsId}/chat-reports`,
      }
    );
  }

  if (edufestStaff) {
    links.push({
      id: 'edufest-2026',
      title: t('edufest-readiness.nav_title'),
      href: `/${personalOrWsId}/edufest-2026`,
    });
  }

  return links;
}
