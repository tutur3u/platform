import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { getWorkspaceTimezone } from '@/lib/attendance-today';
import {
  getContactsWorkspacePermissions,
  getContactsWorkspaceUserLink,
} from '@/lib/workspace';
import AttendanceExportCard from './attendance-export-card';
import GroupAttendanceSelector from './group-attendance-selector';

export const metadata: Metadata = {
  title: 'Attendance',
  description:
    'Manage Attendance in the Users area of your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{
    locale: string;
    wsId: string;
  }>;
}

export default async function WorkspaceUserAttendancePage({ params }: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        const t = await getTranslations();

        // Satellites resolve the actor from Tuturuuu app-session auth, then look
        // up the workspace-user link with that id (never via Supabase-backed
        // user helpers — see the internal-app-auth guard).
        const actor = await getSatelliteAppSessionUser('contacts');
        const [user, permissions] = await Promise.all([
          getContactsWorkspaceUserLink(wsId, actor ?? undefined),
          getContactsWorkspacePermissions(wsId, actor ?? undefined),
        ]);

        if (!user) {
          console.error('Failed to fetch current workspace user');
          notFound();
        }

        if (!permissions) notFound();
        const { containsPermission } = permissions;

        const canCheckUserAttendance = containsPermission(
          'check_user_attendance'
        );
        if (!canCheckUserAttendance) {
          notFound();
        }

        const workspaceTimezone = await getWorkspaceTimezone(
          await createAdminClient(),
          wsId
        );
        const hasManageUsers = containsPermission('manage_users');
        const canUpdateAttendance = containsPermission(
          'update_user_attendance'
        );

        return (
          <>
            <FeatureSummary
              pluralTitle={t('ws-user-attendance.plural')}
              singularTitle={t('ws-user-attendance.singular')}
              description={t('ws-user-attendance.description')}
            />
            <Separator className="my-4" />
            <Tabs defaultValue="groups" className="space-y-6">
              <TabsList>
                <TabsTrigger value="groups">
                  {t('ws-user-attendance.selector_title')}
                </TabsTrigger>
                <TabsTrigger value="export">
                  {t('ws-user-attendance.export.title')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="groups" className="mt-0">
                <GroupAttendanceSelector
                  wsId={wsId}
                  workspaceUserId={user?.virtual_user_id}
                  hasManageUsers={hasManageUsers}
                  canUpdateAttendance={canUpdateAttendance}
                  workspaceTimezone={workspaceTimezone}
                />
              </TabsContent>
              <TabsContent value="export" className="mt-0">
                <AttendanceExportCard wsId={wsId} />
              </TabsContent>
            </Tabs>
          </>
        );
      }}
    </WorkspaceWrapper>
  );
}
