import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { listTutoringSessions } from '@tuturuuu/internal-api';
import type { ListTutoringSessionsParams } from '@tuturuuu/internal-api/tutoring';
import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useMemo } from 'react';
import { campusSchedulePage, loadCampusSchedule } from './tutoring-campus';
import { campusConfirmations } from './tutoring-campus-cache';

export function useTutoringSchedule(
  wsId: string,
  query: ListTutoringSessionsParams,
  campus: string,
  page: number,
  pageSize: number,
  policyQuery: UseQueryResult<{ policy: TutoringPolicy }>
) {
  const actorId = useWorkspaceActor()?.actorId;
  const policy = policyQuery.data?.policy;
  const policyError = !!campus && policyQuery.isError;
  type Schedule = Awaited<ReturnType<typeof listTutoringSessions>>;
  const result = useQuery<Schedule>({
    enabled: !campus || !!policy,
    // Never show a previous campus or an unfiltered page during a campus read.
    placeholderData: (previous, source) =>
      !campus && source?.queryKey[1] === wsId && source.queryKey[3] !== 'campus'
        ? previous
        : undefined,
    staleTime: 2 * 60_000,
    gcTime: campus ? 0 : 15 * 60_000,
    refetchOnWindowFocus: false,
    retry: campus ? false : 1,
    queryKey: campus
      ? ['tutoring-sessions', wsId, query, 'campus', campus, actorId]
      : ['tutoring-sessions', wsId, query, page, pageSize],
    queryFn: (context) =>
      campus
        ? loadCampusSchedule(
            wsId,
            query,
            context.signal,
            actorId && typeof window !== 'undefined'
              ? campusConfirmations.forSchedule(wsId, actorId)
              : undefined
          )
        : listTutoringSessions(wsId, { ...query, page, pageSize }),
  });
  const data = useMemo(() => {
    if (!campus) return result.data;
    if (!policy || !result.data || result.isError) return undefined;
    return campusSchedulePage(result.data.data, policy, campus, page, pageSize);
  }, [campus, result.data, result.isError, policy, page, pageSize]);

  return {
    result,
    sessions: data?.data ?? [],
    rows: result.data?.data ?? [],
    loading: result.isLoading || (!!campus && policyQuery.isPending),
    failed: policyError || result.isError,
    retry: () => {
      if (policyError) void policyQuery.refetch();
      else void result.refetch();
    },
    pagination: {
      count: data?.count ?? 0,
      page: data?.page ?? page,
      pageSize: data?.pageSize ?? pageSize,
    },
  };
}
