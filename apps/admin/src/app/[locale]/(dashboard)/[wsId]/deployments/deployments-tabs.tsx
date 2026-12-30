'use client';

import type { DeploymentFeed as Feed } from '@tuturuuu/internal-api/infrastructure';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import type { ReactNode } from 'react';
import { DeploymentFeed } from './deployment-feed';
import { ReleaseSchedules } from './schedules/release-schedules';
import { DeploymentTimeline } from './timeline/deployment-timeline';

export const DEPLOYMENT_VIEWS = [
  'all',
  'schedules',
  'lanes',
  'timeline',
] as const;
export type DeploymentView = (typeof DEPLOYMENT_VIEWS)[number];

/**
 * The page's views, bound to `?view=` so each one has a link. Scheduled
 * releases, and lanes and releases, are only for root viewers; section
 * grantees get the read-only feed and timeline.
 */
export function DeploymentsTabs({
  canViewLanes,
  initial,
  viewer,
  lanes,
}: {
  canViewLanes: boolean;
  initial?: Feed;
  viewer: string;
  lanes: ReactNode;
}) {
  const t = useTranslations('deployments.tabs');
  const views = canViewLanes
    ? DEPLOYMENT_VIEWS
    : DEPLOYMENT_VIEWS.filter(
        (view) => view !== 'lanes' && view !== 'schedules'
      );
  const [view, setView] = useQueryState(
    'view',
    parseAsStringLiteral(views).withDefault('all')
  );
  return (
    <Tabs
      value={view}
      onValueChange={(next) =>
        void setView(next === 'all' ? null : (next as DeploymentView), {
          shallow: next !== 'lanes' || Boolean(lanes),
        })
      }
    >
      <TabsList>
        <TabsTrigger value="all">{t('all')}</TabsTrigger>
        {canViewLanes && (
          <TabsTrigger value="schedules">{t('schedules')}</TabsTrigger>
        )}
        {canViewLanes && <TabsTrigger value="lanes">{t('lanes')}</TabsTrigger>}
        <TabsTrigger value="timeline">{t('timeline')}</TabsTrigger>
      </TabsList>
      <TabsContent value="all" className="mt-6">
        <DeploymentFeed key={viewer} initial={initial} viewer={viewer} />
      </TabsContent>
      {canViewLanes && (
        <TabsContent value="schedules" className="mt-6">
          <ReleaseSchedules />
        </TabsContent>
      )}
      {canViewLanes && (
        <TabsContent value="lanes" className="mt-6">
          {lanes ?? <Skeleton className="h-40 w-full" />}
        </TabsContent>
      )}
      <TabsContent value="timeline" className="mt-6">
        <DeploymentTimeline />
      </TabsContent>
    </Tabs>
  );
}
