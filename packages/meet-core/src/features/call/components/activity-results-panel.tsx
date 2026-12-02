'use client';

import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, ExternalLink, TriangleAlert } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { getMeetActivityResults } from '@tuturuuu/internal-api/meet-call-results';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import {
  type MeetActivityResults,
  meetActivityResultsSchema,
} from '../lib/activity-results';
import { ActivityResultsMine } from './activity-results-mine';
import { ActivityResultsOverview } from './activity-results-overview';
import { activityResultsQueryKey } from './activity-results-release';
import { ActivityResultsTable } from './activity-results-table';

export type ActivityResultsPanelState =
  | { kind: 'loading' }
  | { kind: 'error'; retry: () => void }
  | { kind: 'hidden' }
  | { kind: 'empty'; role: MeetActivityResults['role'] }
  | {
      kind: 'manager';
      data: Extract<MeetActivityResults, { role: 'manager' }>;
    }
  | {
      kind: 'participant';
      data: Extract<MeetActivityResults, { role: 'participant' }>;
    };

/**
 * Activity results on the ended-meeting page. The server decides the view:
 * hosts get class results with marking and release, everyone else only their
 * own released results. Nothing renders for a learner with nothing released.
 * `teachHref` links hosts to the workspace's Teach reports, which keep their
 * own grades; Meet results are not copied there.
 */
export function ActivityResultsPanel({
  className,
  meetingId,
  teachHref,
}: {
  className?: string;
  meetingId: string;
  teachHref?: string | null;
}) {
  const query = useQuery({
    queryKey: activityResultsQueryKey(meetingId),
    queryFn: async () =>
      meetActivityResultsSchema.parse(await getMeetActivityResults(meetingId)),
    // One retry for a transient failure; a 4xx answer is final.
    retry: (count, error) =>
      count < 1 && !(error instanceof InternalApiError && error.status < 500),
    retryDelay: 500,
  });

  const state: ActivityResultsPanelState = query.isPending
    ? { kind: 'loading' }
    : query.isError
      ? query.error instanceof InternalApiError &&
        [401, 403, 404].includes(query.error.status)
        ? { kind: 'hidden' }
        : { kind: 'error', retry: () => void query.refetch() }
      : query.data.role === 'manager'
        ? query.data.attempts.length
          ? { kind: 'manager', data: query.data }
          : { kind: 'empty', role: 'manager' }
        : query.data.results.length
          ? { kind: 'participant', data: query.data }
          : { kind: 'hidden' };

  if (state.kind === 'hidden') return null;
  return (
    <div className={className}>
      <ActivityResultsView
        meetingId={meetingId}
        state={state}
        teachHref={teachHref}
      />
    </div>
  );
}

export function ActivityResultsView({
  meetingId,
  state,
  teachHref,
}: {
  meetingId: string;
  state: ActivityResultsPanelState;
  teachHref?: string | null;
}) {
  const t = useTranslations('meet.activity_results');
  switch (state.kind) {
    case 'hidden':
      return null;
    case 'loading':
      return (
        <section
          aria-busy="true"
          aria-label={t('title')}
          className="grid gap-3"
        >
          <Skeleton className="h-6 w-40" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton className="h-24 rounded-xl" key={index} />
            ))}
          </div>
        </section>
      );
    case 'error':
      return (
        <Empty
          action={
            <Button onClick={state.retry} size="sm" variant="outline">
              {t('retry')}
            </Button>
          }
          compact
          description={t('error_description')}
          headingLevel={2}
          icon={TriangleAlert}
          title={t('error_title')}
        />
      );
    case 'empty':
      return (
        <Empty
          compact
          dashed
          description={t('empty_description')}
          headingLevel={2}
          icon={ClipboardCheck}
          title={t('empty_title')}
        />
      );
    case 'participant':
      return <ActivityResultsMine data={state.data} />;
    case 'manager':
      return (
        <section
          aria-labelledby="meet-activity-results-title"
          className="grid gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              className="font-semibold text-lg tracking-tight"
              id="meet-activity-results-title"
            >
              {t('title')}
            </h2>
            {teachHref && (
              <Button asChild size="sm" variant="outline">
                <a href={teachHref} rel="noopener noreferrer" target="_blank">
                  <ExternalLink className="size-4" />
                  {t('open_in_teach')}
                </a>
              </Button>
            )}
          </div>
          <Tabs defaultValue="overview">
            <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
              <TabsTrigger value="overview">{t('overview')}</TabsTrigger>
              <TabsTrigger value="results">{t('results')}</TabsTrigger>
            </TabsList>
            <TabsContent className="grid gap-4" value="overview">
              <ActivityResultsOverview
                data={state.data}
                meetingId={meetingId}
              />
            </TabsContent>
            <TabsContent value="results">
              <ActivityResultsTable data={state.data} meetingId={meetingId} />
            </TabsContent>
          </Tabs>
        </section>
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
