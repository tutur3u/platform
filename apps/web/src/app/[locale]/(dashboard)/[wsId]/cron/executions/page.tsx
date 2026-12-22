import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Separator } from '@tuturuuu/ui/separator';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CustomDataTable } from '@/components/custom-data-table';
import {
  CRON_RUN_LIST_COLUMNS,
  getWorkspaceCronReader,
} from '@/lib/managed-cron/workspace-reader';
import type { ManagedWorkspaceCronExecution } from '../types';
import { getColumns } from './columns';

export const metadata: Metadata = {
  title: 'Executions',
  description: 'Manage Executions in the Cron area of your Tuturuuu workspace.',
};

type CronReader = NonNullable<
  Awaited<ReturnType<typeof getWorkspaceCronReader>>
>;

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

export default async function WorkspaceCronExecutionsPage({
  params,
  searchParams,
}: Props) {
  const t = await getTranslations();
  const { locale, wsId } = await params;
  const reader = await getWorkspaceCronReader(wsId);
  if (!reader) notFound();
  const { data, count } = await getData(reader, await searchParams);

  const executions = data.map((e) => ({
    ...e,
    job: e.workspace_cron_jobs?.name ?? e.job_id,
    href: `/${wsId}/cron/executions/${e.id}`,
  }));

  return (
    <>
      <FeatureSummary
        pluralTitle={t('ws-cron-executions.plural')}
        singularTitle={t('ws-cron-executions.singular')}
        description={t('ws-cron-executions.description')}
      />
      <Separator className="my-4" />
      <CustomDataTable
        data={executions}
        namespace="cron-execution-data-table"
        columnGenerator={getColumns}
        extraData={{ locale, wsId }}
        count={count}
        defaultVisibility={{
          id: false,
        }}
      />

      {/* {DEV_MODE && <Executions />} */}
    </>
  );
}

async function getData(
  reader: CronReader,
  {
    q,
    page = '1',
    pageSize = '10',
    retry = true,
  }: SearchParams & { retry?: boolean } = {}
) {
  const queryBuilder = reader.sbAdmin
    .from('workspace_cron_executions')
    .select(`${CRON_RUN_LIST_COLUMNS}, workspace_cron_jobs!inner(name)`, {
      count: 'exact',
    })
    .eq('workspace_cron_jobs.ws_id', reader.wsId)
    .order('created_at', { ascending: false });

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
    return getData(reader, { q, pageSize, retry: false });
  }

  return { data, count } as unknown as {
    data: ManagedWorkspaceCronExecution[];
    count: number;
  };
}
