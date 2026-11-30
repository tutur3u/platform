import { AlertTriangle, ExternalLink, Milestone } from '@tuturuuu/icons';
import { OpsPageHeader, StatePanel, StatTile } from '@tuturuuu/ui/custom/ops';
import { cn } from '@tuturuuu/utils/format';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatUtcTime } from '@/lib/fleet/format';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { buildRoadmapAnalytics } from '@/lib/roadmap-admin/analytics';
import {
  filterRows,
  parseRoadmapFilter,
  ROADMAP_FILTERS,
  type RoadmapFilter,
} from '@/lib/roadmap-admin/roadmap-admin';
import { getRoadmapAdminView } from '@/lib/roadmap-admin/roadmap-admin.server';
import { enforceInfrastructureRootWorkspace } from '../enforce-infrastructure-root';
import type { ProductionTranslator } from '../production/production-summary';
import { RoadmapAnalyticsCharts } from './roadmap-analytics';
import { RoadmapTrack } from './roadmap-track';

export const metadata: Metadata = {
  title: 'Roadmap',
  description:
    'Every roadmap deliverable with its evidence, owner and production state.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ status?: string | string[] }>;
}

const PUBLIC_ROADMAP = 'https://tuturuuu.com/roadmap';

const linkButtonClassName =
  'inline-flex h-9 items-center gap-2 rounded-md border border-border bg-background px-3 font-medium text-sm hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4';

export default async function RoadmapAdminPage({
  params,
  searchParams,
}: Props) {
  await connection();
  const { wsId } = await params;
  await enforceInfrastructureRootWorkspace(wsId);
  const viewer = await authorizeInfrastructureAdminRequest(
    'view_infrastructure'
  );
  if (!viewer.ok) notFound();

  const filter = parseRoadmapFilter((await searchParams).status);
  const [{ generatedAt, view }, rawT, rawProductionT, locale] =
    await Promise.all([
      getRoadmapAdminView(),
      getTranslations('roadmap-admin'),
      getTranslations('production-status'),
      getLocale(),
    ]);
  const t: ProductionTranslator = (key, values) =>
    rawT(key as never, values as never);
  const productionT: ProductionTranslator = (key, values) =>
    rawProductionT(key as never, values as never);

  const countFor = (entry: RoadmapFilter) =>
    entry === 'all'
      ? view.total
      : entry === 'attention'
        ? view.attention
        : view.totals[entry];
  const analytics = buildRoadmapAnalytics(
    view.tracks.flatMap((track) => track.rows),
    new Date(generatedAt)
  );
  const tracks = view.tracks
    .map((track) => ({ ...track, rows: filterRows(track.rows, filter) }))
    .filter((track) => track.rows.length > 0);

  return (
    <div className="space-y-4">
      <OpsPageHeader
        actions={
          <a
            className={linkButtonClassName}
            href={PUBLIC_ROADMAP}
            rel="noreferrer"
            target="_blank"
          >
            <ExternalLink />
            {t('public_roadmap')}
          </a>
        }
        icon={<Milestone />}
        meta={
          <span>
            {productionT('snapshot', {
              time: formatUtcTime(generatedAt, locale),
            })}
          </span>
        }
        title={t('title')}
      />

      {view.facts === 'unavailable' ? (
        <StatePanel
          detail={t(
            `facts_unavailable.${view.factsReason ?? 'request_failed'}`
          )}
          icon={<AlertTriangle />}
          title={t('facts_unavailable.title')}
          tone="warning"
        />
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          detail={t('tiles.live_detail', { total: view.total })}
          label={t('status.live')}
          tone="positive"
          unknownLabel={productionT('unknown')}
          value={view.totals.live}
        />
        <StatTile
          detail={t('tiles.blocked_detail', { count: view.blocked })}
          href={`/${wsId}/roadmap?status=waiting_for_prod_sync`}
          label={t('status.waiting_for_prod_sync')}
          tone={view.totals.waiting_for_prod_sync > 0 ? 'warning' : 'positive'}
          unknownLabel={productionT('unknown')}
          value={view.totals.waiting_for_prod_sync}
        />
        <StatTile
          href={`/${wsId}/roadmap?status=waiting_for_merge`}
          label={t('status.waiting_for_merge')}
          tone="info"
          unknownLabel={productionT('unknown')}
          value={view.totals.waiting_for_merge}
        />
        <StatTile
          href={`/${wsId}/roadmap?status=in_progress`}
          label={t('status.in_progress')}
          tone="info"
          unknownLabel={productionT('unknown')}
          value={view.totals.in_progress}
        />
        <StatTile
          className="col-span-2 lg:col-span-1"
          detail={t('tiles.planned_detail', { count: view.totals.planned })}
          label={t('tiles.shipped_7d')}
          tone="neutral"
          unknownLabel={productionT('unknown')}
          value={view.shippedLast7Days}
        />
      </div>

      <RoadmapAnalyticsCharts analytics={analytics} locale={locale} t={t} />

      <nav aria-label={t('filter_label')} className="flex flex-wrap gap-2">
        {ROADMAP_FILTERS.map((entry) => (
          <Link
            aria-current={entry === filter ? 'page' : undefined}
            className={cn(
              'inline-flex h-8 items-center gap-2 rounded-full border border-border px-3 text-sm hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              entry === filter &&
                'border-foreground bg-foreground/5 font-medium'
            )}
            href={`/${wsId}/roadmap?status=${entry}`}
            key={entry}
          >
            {entry === 'attention' || entry === 'all'
              ? t(`filters.${entry}`)
              : t(`status.${entry}`)}
            <span className="text-muted-foreground text-xs tabular-nums">
              {countFor(entry)}
            </span>
          </Link>
        ))}
      </nav>

      {tracks.length === 0 ? (
        <StatePanel title={t('empty')} />
      ) : (
        tracks.map((track) => (
          <RoadmapTrack
            key={track.id}
            productionT={productionT}
            t={t}
            track={track}
          />
        ))
      )}
    </div>
  );
}
