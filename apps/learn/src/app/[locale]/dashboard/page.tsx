import { getSatelliteAppSession } from '@tuturuuu/satellite/auth';
import {
  getPendingWorkspaceInvitations,
  SatelliteWorkspaceInvitationList,
} from '@tuturuuu/satellite/workspace-invitation';
import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import { headers } from 'next/headers';
import { NoWorkspaceState } from '@/components/learner-shell';
import { ParentPendingLinks } from '@/components/parent-pending-links';
import { redirect } from '@/i18n/navigation';
import {
  getLearnRenderBootstrap,
  isLearnBootstrapAuthFailure,
} from '@/lib/render-bootstrap';
import { loadParentPendingLinks } from '@/lib/render-parent-links';

export const unstable_instant = false;

export default async function DashboardEntryPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const requestHeaders = await headers();
  const appSession = await getSatelliteAppSession('learn');

  if (!appSession) {
    return redirect({ href: '/login?next=/dashboard', locale });
  }

  let bootstrap: Awaited<ReturnType<typeof getLearnRenderBootstrap>>;
  try {
    bootstrap = await getLearnRenderBootstrap(
      runtimeAppBase() !== '/lms/learn'
    );
  } catch (error) {
    if (isLearnBootstrapAuthFailure(error)) {
      redirect({ href: '/login?next=/dashboard&refresh=1', locale });
    }

    throw error;
  }

  const workspaceId = bootstrap?.workspaces[0]?.id;
  if (!workspaceId) {
    const [invitations, parentLinks] = await Promise.all([
      getPendingWorkspaceInvitations(requestHeaders),
      loadParentPendingLinks(appSession.sub),
    ]);

    if (invitations.length > 0) {
      return (
        <SatelliteWorkspaceInvitationList
          afterDeclineHref="/dashboard"
          invitations={invitations}
        />
      );
    }

    // A parent with no accepted link yet lands on the links awaiting consent.
    if (parentLinks.kind === 'ready') {
      return <ParentPendingLinks state={parentLinks} />;
    }

    return <NoWorkspaceState />;
  }

  redirect({ href: `/${workspaceId}`, locale });
}
