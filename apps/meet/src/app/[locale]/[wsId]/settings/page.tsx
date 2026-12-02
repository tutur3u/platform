import { SETTINGS_TAB_PARAM } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { resolveMeetSettingsRedirectHref } from '@/runtime/meet-settings-tab';
import { getMeetWorkspaceContext } from '../workspace-context';

export default async function MeetWorkspaceSettingsRedirectPage({
  params,
  searchParams,
}: {
  params: Promise<{ wsId: string; locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [{ wsId: id, locale }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const { user, workspaceSlug, wsId } = await getMeetWorkspaceContext(id);
  const canManageMeetSettings = await getPermissions({ user, wsId })
    .then(
      (permissions) =>
        Boolean(permissions) &&
        !permissions?.withoutPermission('manage_workspace_settings')
    )
    .catch(() => false);
  const rawTab = resolvedSearchParams[SETTINGS_TAB_PARAM];
  const requestedTab = Array.isArray(rawTab) ? rawTab[0] : rawTab;

  redirect(
    resolveMeetSettingsRedirectHref({
      canManageMeetSettings,
      locale,
      requestedTab,
      workspaceSlug,
    })
  );
}
