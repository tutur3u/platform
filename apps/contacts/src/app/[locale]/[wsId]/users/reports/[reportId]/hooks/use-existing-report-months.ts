'use client';

import { useQuery } from '@tanstack/react-query';
import { listWorkspaceGroupReportDashboard } from '@tuturuuu/internal-api';
import {
  isReportMonth,
  reportMonthBounds,
} from '@tuturuuu/users-core/features/reports/report-month';

/**
 * Months this student already has a monthly report for in this class, as
 * `YYYY-MM`. The key sits in the family the report mutations invalidate, so a
 * create or delete refreshes it. A month counts only when the saved period
 * spans exactly that month, the same match the create route rejects.
 */
export function useExistingReportMonths({
  enabled,
  groupId,
  userId,
  wsId,
}: {
  enabled: boolean;
  groupId?: string | null;
  userId?: string | null;
  wsId: string;
}) {
  return useQuery({
    queryKey: ['ws', wsId, 'group', groupId, 'user', userId, 'reports'],
    queryFn: () =>
      listWorkspaceGroupReportDashboard({
        workspaceId: wsId,
        groupId: groupId!,
        userId,
      }),
    enabled: enabled && Boolean(wsId && groupId && userId),
    select: (data) =>
      new Set(
        data.reports.flatMap((report) => {
          const month = report.period_start?.slice(0, 7);
          return report.cadence === 'monthly' &&
            isReportMonth(month) &&
            reportMonthBounds(month).start === report.period_start &&
            reportMonthBounds(month).end === report.period_end
            ? [month]
            : [];
        })
      ),
    staleTime: 30_000,
  });
}
