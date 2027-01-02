import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { canOpenManagement, isWorkspaceMember } from '@/lib/management-access';
import { readTimeTrackingPage } from '@tuturuuu/utils/time-tracking-page';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import {
  getGroupedSessionsPaginated,
  getTimeTrackingStats,
} from '@/lib/time-tracking-helper';
import TimeTrackerManagementClient from './client';

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{
    period?: string;
    page?: string;
    limit?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
  }>;
}

export const metadata: Metadata = {
  title: 'Time Tracker Management',
  description:
    'Comprehensive time tracking analytics and session management dashboard',
};

export default async function TimeTrackerManagementPage({
  params,
  searchParams,
}: Props) {
  await connection();
  // Resolve access before returning the streamed workspace tree.
  const user = await getSatelliteAppSessionUser('track');
  const { wsId: requestedWsId } = await params;
  if (!user || !(await canOpenManagement(user, requestedWsId))) notFound();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        if (!(await isWorkspaceMember(user.id, wsId))) notFound();

        const searchParamsResolved = await searchParams;
        const supabase = await createAdminClient({ noCookie: true });

        // Parse search parameters
        const period =
          (searchParamsResolved?.period as 'day' | 'week' | 'month') || 'day';
        const { limit, page } = readTimeTrackingPage(searchParamsResolved, 20);
        const search = searchParamsResolved?.search || '';
        const startDate = searchParamsResolved?.startDate || '';
        const endDate = searchParamsResolved?.endDate || '';

        // Get paginated sessions and stats
        const [groupedSessionsResult, stats] = await Promise.all([
          getGroupedSessionsPaginated(
            wsId,
            period,
            {
              page,
              limit,
              search,
              startDate: startDate || undefined,
              endDate: endDate || undefined,
            },
            supabase,
            { viewerUserId: user.id, admin: supabase }
          ),
          getTimeTrackingStats(wsId, undefined, supabase),
        ]);

        return (
          <TimeTrackerManagementClient
            wsId={wsId}
            groupedSessions={groupedSessionsResult.data}
            pagination={groupedSessionsResult.pagination}
            stats={stats}
            currentPeriod={period}
            currentStartDate={startDate}
            currentEndDate={endDate}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
