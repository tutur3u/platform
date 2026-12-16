'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import type { ReactNode } from 'react';
import { DeploymentFeed } from './deployment-feed';
import { DeploymentTimeline } from './timeline/deployment-timeline';

export const DEPLOYMENT_VIEWS = ['all', 'lanes', 'timeline'] as const;
export type DeploymentView = (typeof DEPLOYMENT_VIEWS)[number];

/**
 * The page's views, bound to `?view=` so each one has a link. Lanes and
 * releases are passed in only for root viewers; section grantees get the
 * read-only feed and timeline.
 */
export function DeploymentsTabs({ lanes }: { lanes?: ReactNode }) {
  const t = useTranslations('deployments.tabs');
  const views = lanes
    ? DEPLOYMENT_VIEWS
    : DEPLOYMENT_VIEWS.filter((view) => view !== 'lanes');
  const [view, setView] = useQueryState(
    'view',
    parseAsStringLiteral(views).withDefault('all')
  );
  return (
    <Tabs
      value={view}
      onValueChange={(next) =>
        void setView(next === 'all' ? null : ((next as DeploymentView) ?? null))
      }
    >
      <TabsList>
        <TabsTrigger value="all">{t('all')}</TabsTrigger>
        {lanes && <TabsTrigger value="lanes">{t('lanes')}</TabsTrigger>}
        <TabsTrigger value="timeline">{t('timeline')}</TabsTrigger>
      </TabsList>
      <TabsContent value="all" className="mt-6">
        <DeploymentFeed />
      </TabsContent>
      {lanes && (
        <TabsContent value="lanes" className="mt-6">
          {lanes}
        </TabsContent>
      )}
      <TabsContent value="timeline" className="mt-6">
        <DeploymentTimeline />
      </TabsContent>
    </Tabs>
  );
}
