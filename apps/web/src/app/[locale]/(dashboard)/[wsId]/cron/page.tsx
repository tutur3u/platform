import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import LoadingStatisticCard from '@/components/loading-statistic-card';
import ExecutionStatistics from './executions';
import JobsStatistics from './jobs';
import { PlatformJobs } from './platform-jobs';

export const metadata: Metadata = {
  title: 'Cron',
  description: 'Manage Cron in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{
    wsId: string;
  }>;
}

export default async function WorkspaceHomePage({ params }: Props) {
  const { wsId } = await params;
  const t = await getTranslations();
  // The same permission as the API behind the list, which checks it again.
  const permissions = await getPermissions({ wsId });
  const isOperator =
    permissions?.wsId === ROOT_WORKSPACE_ID &&
    permissions.containsPermission('manage_workspace_secrets');

  return (
    <>
      <FeatureSummary
        pluralTitle={t('sidebar_tabs.cron')}
        singularTitle={t('sidebar_tabs.cron')}
        description={t('ws-cron.description')}
      />
      <Separator className="my-4" />
      <div className="grid items-end gap-4 md:grid-cols-2">
        <Suspense fallback={<LoadingStatisticCard />}>
          <JobsStatistics wsId={wsId} />
        </Suspense>

        <Suspense fallback={<LoadingStatisticCard />}>
          <ExecutionStatistics wsId={wsId} />
        </Suspense>
      </div>
      {isOperator && <PlatformJobs />}
    </>
  );
}
