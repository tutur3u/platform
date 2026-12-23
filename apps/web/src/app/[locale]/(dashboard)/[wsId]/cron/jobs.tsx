import { getTranslations } from 'next-intl/server';
import StatisticCard from '@/components/cards/StatisticCard';
import { getWorkspaceCronReader } from '@/lib/managed-cron/workspace-reader';

export default async function JobsStatistics({
  wsId,
  className,
}: {
  wsId: string;
  className?: string;
  redirect?: boolean;
}) {
  const reader = await getWorkspaceCronReader(wsId);
  if (!reader) return null;
  const t = await getTranslations();

  const { count } = await reader.sbAdmin
    .from('workspace_cron_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('ws_id', reader.wsId);

  return (
    <StatisticCard
      title={t('workspace-ai-layout.jobs')}
      value={count}
      href={`/${wsId}/cron/jobs`}
      className={className}
    />
  );
}
