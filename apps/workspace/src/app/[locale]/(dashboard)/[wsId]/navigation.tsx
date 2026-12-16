import {
  getLaunchableApp,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { resolveWorkspaceId } from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import {
  createDashboardNavigationIcon,
  type DashboardNavigationLink,
} from './navigation-icon-descriptor';

type NavigationUser = {
  email?: string;
  id: string;
};

async function createNavigationSupabaseClient() {
  const { createClient } = await import('@tuturuuu/supabase/next/server');
  return createClient();
}

async function createNavigationAdminClient(options?: { noCookie?: boolean }) {
  const { createAdminClient } = await import('@tuturuuu/supabase/next/server');
  return createAdminClient(options);
}

async function loadWorkspaceNavigationHelpers() {
  const workspaceHelperModule =
    await import('@tuturuuu/utils/workspace-helper');
  const { getPermissions, getSecrets } = workspaceHelperModule;
  return {
    getPermissions,
    getSecrets,
  };
}

/**
 * Main platform sidebar links for a workspace. App switching lives in the
 * Platform app launcher next to the logo, while each dedicated app owns its
 * own sidebar navigation.
 */
export async function WorkspaceNavigationLinks({
  wsId,
  personalOrWsId,
  isPersonal,
  user: providedUser,
}: {
  wsId: string;
  personalOrWsId: string;
  isPersonal: boolean;
  isTuturuuuUser?: boolean;
  user?: NavigationUser | null;
}): Promise<DashboardNavigationLink[]> {
  const resolvedWorkspaceId = resolveWorkspaceId(wsId);
  const [supabase, { getTranslations }, workspaceNavigationHelpers] =
    await Promise.all([
      createNavigationSupabaseClient(),
      import('next-intl/server'),
      loadWorkspaceNavigationHelpers(),
    ]);
  const { getPermissions, getSecrets } = workspaceNavigationHelpers;
  const [t, user, secrets, currentOrigin] = await Promise.all([
    getTranslations(),
    providedUser
      ? Promise.resolve(providedUser)
      : import('@tuturuuu/supabase/next/auth-session-user').then(
          async ({ resolveAuthenticatedSessionUser }) =>
            (await resolveAuthenticatedSessionUser(supabase)).user
        ),
    getSecrets({ wsId: resolvedWorkspaceId, forceAdmin: true }),
    getRequestOrigin(),
  ]);
  if (!secrets) notFound();

  const workspacePermissions = await getPermissions({
    user,
    wsId: resolvedWorkspaceId,
  });

  if (!workspacePermissions) {
    if (!user) notFound();

    const sbAdmin = await createNavigationAdminClient({ noCookie: true });
    const {
      loadTaskBoardGuestSharesForWorkspace,
      summarizeTaskBoardGuestShares,
    } = await import('@tuturuuu/tasks-api/server/board-access');
    const guestShares = await loadTaskBoardGuestSharesForWorkspace({
      sbAdmin,
      user,
      workspaceId: resolvedWorkspaceId,
    });
    const guestSummary = summarizeTaskBoardGuestShares(guestShares);

    if (guestSummary.boardCount === 0) notFound();

    const tasksApp = getLaunchableApp('tasks');

    return [
      {
        id: 'tasks',
        appSlug: 'tasks',
        title: t('command_launcher.app_names.tasks'),
        href: tasksApp
          ? resolveLaunchableAppUrl({
              app: tasksApp,
              currentOrigin,
              workspace: { id: resolvedWorkspaceId, personal: isPersonal },
            })
          : undefined,
        aliases: [`/${personalOrWsId}/tasks/boards/*`],
        icon: createDashboardNavigationIcon('CheckCircle2', 'h-5 w-5'),
        external: true,
        experimental: 'beta',
        preferencePlacement: 'root',
      },
    ] satisfies DashboardNavigationLink[];
  }

  return [
    {
      id: 'dashboard',
      title: t('common.dashboard'),
      href: `/${personalOrWsId}`,
      icon: createDashboardNavigationIcon('ChartArea', 'h-5 w-5'),
      matchExact: true,
      preferenceLocked: true,
      preferencePlacement: 'root',
    },
    ...(!isPersonal
      ? [
          {
            id: 'mira',
            title: t('command_launcher.app_names.rewise'),
            href: '/personal',
            aliases: [`/${personalOrWsId}/mira`, `/${personalOrWsId}/mira/*`],
            icon: createDashboardNavigationIcon('Sparkles', 'h-5 w-5'),
            matchExact: true,
            preferenceLocked: true,
            preferencePlacement: 'root',
          } satisfies DashboardNavigationLink,
        ]
      : []),
  ] satisfies DashboardNavigationLink[];
}

async function getRequestOrigin() {
  try {
    const { headers } = await import('next/headers');
    const requestHeaders = await headers();
    const host =
      requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host');
    if (!host) return undefined;
    const protocol =
      requestHeaders.get('x-forwarded-proto') ??
      (host.includes('localhost') ? 'http' : 'https');

    return `${protocol}://${host}`;
  } catch {
    return undefined;
  }
}
