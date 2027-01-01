import '@tanstack/react-start/server-only';
import {
  deferSatelliteCurrentUser,
  getSatelliteAppSessionUser,
  satelliteUserForActor,
} from '@tuturuuu/satellite/auth';
import { getPendingWorkspaceInvitation } from '@tuturuuu/satellite/workspace-invitation';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
  parseSidebarExpandedWidth,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  signedInLoaderTiming,
  type SignedInLoaderTiming,
} from '@tuturuuu/utils/signed-in-loader-timing';
import { getRequestWorkspace } from '@tuturuuu/utils/request-workspace';
import { listVisibleConnectionsForPage } from '@tuturuuu/utils/calendar-visible-connections';
import { notFound, redirect } from './next-navigation';
import { cookies, headers } from './request-context';

export async function workspaceModel(
  id: string,
  timing: SignedInLoaderTiming = signedInLoaderTiming()
) {
  const user = await timing.measure('workspace-actor', () =>
    getSatelliteAppSessionUser('calendar')
  );
  if (!user?.id) redirect('/login');
  const workspace = await timing.measure('workspace', () =>
    getRequestWorkspace(id, { useAdmin: true, user })
  );
  if (!workspace?.joined) {
    const invitation = await timing.measure('invitation', async () =>
      getPendingWorkspaceInvitation(id, await headers())
    );
    if (invitation) return { kind: 'invitation' as const, invitation };
  }
  if (!workspace) notFound();
  if (!workspace.joined) redirect('/');
  return { kind: 'workspace' as const, workspace, user: { id: user.id } };
}

export async function workspaceShellModel(
  scope: Extract<
    Awaited<ReturnType<typeof workspaceModel>>,
    { kind: 'workspace' }
  >,
  timing: SignedInLoaderTiming = signedInLoaderTiming()
) {
  const { workspace, user } = scope;
  const cookieStore = await cookies();
  const behavior = parseSidebarBehavior(cookieStore);
  const admin = await createAdminClient({ noCookie: true });
  const [calendarConnections, profile] = await Promise.all([
    timing.measure('connections', () =>
      listVisibleConnectionsForPage(admin, {
        userId: user.id,
        wsId: workspace.id,
      })
    ),
    timing.measure('profile', () =>
      deferSatelliteCurrentUser('calendar', timing)
    ),
  ]);
  return {
    kind: 'workspace' as const,
    workspace,
    user: { id: user.id },
    // Settles after the page is sent; see useDeferredUser.
    profile: satelliteUserForActor(profile.read, user.id),
    behavior,
    behaviorUpdatedAt: getSidebarBehaviorUpdatedAt(cookieStore),
    defaultCollapsed: getSidebarCollapsedState(cookieStore, behavior),
    sidebarExpandedWidth: parseSidebarExpandedWidth(
      (await headers()).get('cookie')
    ),
    calendarConnections,
  };
}
export type CalendarWorkspaceModel = Extract<
  Awaited<ReturnType<typeof workspaceShellModel>>,
  { kind: 'workspace' }
>;
