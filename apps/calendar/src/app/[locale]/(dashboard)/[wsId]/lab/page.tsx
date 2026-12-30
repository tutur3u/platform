import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { TaskDialogWrapper } from '@tuturuuu/tasks-ui/tu-do/shared/task-dialog-wrapper';
import { CalendarSyncProvider } from '@tuturuuu/ui/hooks/use-calendar-sync';
import { fetchUserWorkspaceCalendarGoogleTokenForClient } from '@tuturuuu/utils/calendar-auth-token';
import { listVisibleConnectionsForPage } from '@tuturuuu/utils/calendar-visible-connections';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import CalendarLabClientPage from './client';

export const metadata: Metadata = {
  title: 'Calendar Lab',
  description: 'Smart Scheduling Algorithm Visualization & Debugging Lab.',
};

interface PageProps {
  params: Promise<{
    wsId: string;
    locale: string;
  }>;
}

export default async function CalendarLabPage({ params }: PageProps) {
  await connection();

  const { wsId } = await params;
  const user = await getSatelliteAppSessionUser('calendar');

  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(wsId, { useAdmin: true, user });
  if (!workspace) notFound();

  const permissions = await getPermissions({ user, wsId });
  if (!permissions) notFound();
  const { withoutPermission } = permissions;

  const isEmployee = isVerifiedTuturuuuStaffSession(
    user &&
      (await getVerifiedAuthUser(
        await createAdminClient({ noCookie: true }),
        user.id
      ))
  );
  if (!isEmployee) redirect(`/${wsId}`);

  if (withoutPermission('manage_calendar')) redirect(`/${wsId}`);

  const sbAdmin = await createAdminClient({ noCookie: true });

  const [googleToken, calendarConnections] = await Promise.all([
    fetchUserWorkspaceCalendarGoogleTokenForClient(sbAdmin, {
      wsId: workspace.id,
      userId: user.id,
    }),
    listVisibleConnectionsForPage(sbAdmin, {
      userId: user.id,
      wsId: workspace.id,
    }),
  ]);

  const isPersonalWorkspace = workspace.id === user.id;

  return (
    <TaskDialogWrapper
      isPersonalWorkspace={isPersonalWorkspace}
      wsId={workspace.id}
    >
      <CalendarSyncProvider
        wsId={workspace.id}
        experimentalGoogleToken={googleToken}
        initialCalendarConnections={calendarConnections}
      >
        <div className="flex h-[calc(100vh-2rem)] w-full flex-col">
          <CalendarLabClientPage
            workspace={workspace}
            googleToken={googleToken}
            calendarConnections={calendarConnections}
          />
        </div>
      </CalendarSyncProvider>
    </TaskDialogWrapper>
  );
}
