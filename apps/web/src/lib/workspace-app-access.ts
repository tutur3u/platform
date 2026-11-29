import type { PermissionId } from '@tuturuuu/types';
import {
  LAUNCHABLE_APPS,
  type LaunchableAppSlug,
} from '@tuturuuu/utils/launchable-apps';

export function getDisabledWorkspaceApps({
  aiOnly,
  canUseMail,
  hasPermission,
  isAiEnabled,
  isSheetsEnabled,
  isShortenerEnabled,
  isSlidesEnabled,
  isWikiEnabled,
}: {
  aiOnly: boolean;
  canUseMail: boolean;
  hasPermission: (permission: PermissionId) => boolean;
  isAiEnabled: boolean;
  isSheetsEnabled: boolean;
  isShortenerEnabled: boolean;
  isSlidesEnabled: boolean;
  isWikiEnabled: boolean;
}): ReadonlySet<LaunchableAppSlug> {
  const disabled = new Set<LaunchableAppSlug>();
  if (aiOnly) {
    for (const app of [
      'tasks',
      'calendar',
      'track',
      'documents',
      'finance',
      'inventory',
    ] as const) {
      disabled.add(app);
    }
  }
  if (!hasPermission('manage_projects')) disabled.add('tasks');
  if (!hasPermission('manage_calendar')) disabled.add('calendar');
  if (!hasPermission('manage_documents')) disabled.add('documents');
  if (!hasPermission('view_chat')) disabled.add('chat');
  if (!hasPermission('view_inventory')) disabled.add('inventory');
  if (!hasPermission('manage_drive')) disabled.add('drive');
  if (!hasPermission('manage_forms') && !hasPermission('view_form_analytics')) {
    disabled.add('forms');
  }
  if (
    !hasPermission('manage_users') &&
    !hasPermission('view_users_public_info')
  ) {
    disabled.add('contacts');
  }
  if (!canUseMail) disabled.add('mail');
  if (!isAiEnabled || !hasPermission('ai_lab')) disabled.add('ai');
  if (!isShortenerEnabled) disabled.add('shortener');
  if (aiOnly || !isWikiEnabled) disabled.add('wiki');
  if (aiOnly || !isSlidesEnabled) disabled.add('slides');
  if (aiOnly || !isSheetsEnabled) disabled.add('sheets');
  return disabled;
}

export function getAvailableWorkspaceApps(
  policy: Parameters<typeof getDisabledWorkspaceApps>[0],
  {
    canUseAiTier,
    canUseChatTier,
  }: {
    canUseAiTier: boolean;
    canUseChatTier: boolean;
  }
): LaunchableAppSlug[] {
  const disabled = getDisabledWorkspaceApps(policy);
  return LAUNCHABLE_APPS.flatMap(({ slug }) =>
    disabled.has(slug) ||
    (slug === 'ai' && !canUseAiTier) ||
    (slug === 'chat' && !canUseChatTier)
      ? []
      : [slug]
  );
}
