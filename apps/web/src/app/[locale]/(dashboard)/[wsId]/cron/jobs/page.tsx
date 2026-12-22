import { createAdminClient } from '@tuturuuu/supabase/next/server';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CustomDataTable } from '@/components/custom-data-table';
import { hideCronHeaderValues } from '@/lib/managed-cron/workspace-jobs';
import type { ManagedWorkspaceCronJob } from '../types';
import { getColumns } from './columns';
import { CronJobForm } from './form';

export const metadata: Metadata = {
  title: 'Jobs',
  description: 'Manage Jobs in the Cron area of your Tuturuuu workspace.',
};

interface SearchParams {
  q?: string;
  page?: string;
  pageSize?: string;
}

interface Props {
  params: Promise<{
    locale: string;
    wsId: string;
  }>;
  searchParams: Promise<SearchParams>;
}

export default async function WorkspaceCronJobsPage({
  params,
  searchParams,
}: Props) {
  const t = await getTranslations();
  const { locale, wsId } = await params;
  // The same permission as the layout.
  const permissions = await getPermissions({ wsId });
  if (!permissions || permissions.withoutPermission('ai_lab')) notFound();
  const { data, count } = await getData(permissions.wsId, await searchParams);

  const jobs = data.map((m) => ({
    ...m,
    href: `/${wsId}/cron/jobs/${m.id}`,
  }));

  return (
    <>
      <FeatureSummary
        pluralTitle={t('ws-cron-jobs.plural')}
        singularTitle={t('ws-cron-jobs.singular')}
        description={t('ws-cron-jobs.description')}
        createTitle={t('ws-cron-jobs.create')}
        createDescription={t('ws-cron-jobs.create_description')}
        form={<CronJobForm wsId={wsId} />}
      />
      <Separator className="my-4" />
      <CustomDataTable
        data={jobs}
        namespace="cron-job-data-table"
        columnGenerator={getColumns}
        extraData={{ locale, wsId }}
        count={count}
        defaultVisibility={{
          id: false,
          created_at: false,
        }}
      />
    </>
  );
}

async function getData(
  wsId: string,
  {
    q,
    page = '1',
    pageSize = '10',
    retry = true,
  }: SearchParams & { retry?: boolean } = {}
) {
  const sbAdmin = await createAdminClient();

  const queryBuilder = sbAdmin
    .from('workspace_cron_jobs')
    .select('*', { count: 'exact' })
    .eq('ws_id', wsId)
    .order('name', { ascending: true, nullsFirst: false });

  if (page && pageSize) {
    const parsedPage = parseInt(page, 10);
    const parsedSize = parseInt(pageSize, 10);
    const start = (parsedPage - 1) * parsedSize;
    const end = parsedPage * parsedSize;
    queryBuilder.range(start, end).limit(parsedSize);
  }

  const { data, error, count } = await queryBuilder;

  if (error) {
    if (!retry) throw error;
    return getData(wsId, { q, pageSize, retry: false });
  }

  return { data: data.map(hideCronHeaderValues), count } as unknown as {
    data: ManagedWorkspaceCronJob[];
    count: number;
  };
}
