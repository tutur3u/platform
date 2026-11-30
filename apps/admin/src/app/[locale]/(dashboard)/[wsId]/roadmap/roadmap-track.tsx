import {
  type OpsTone,
  OpsSection,
  opsToneClasses,
  StatusPill,
} from '@tuturuuu/ui/custom/ops';
import { cn } from '@tuturuuu/utils/format';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import type { Status } from '@tuturuuu/roadmap-core/live/status.ts';
import { projectChip, shortSha } from '@/lib/production-status/view';
import type {
  Blocker,
  RoadmapRow,
  RoadmapTrackView,
} from '@/lib/roadmap-admin/roadmap-admin';
import type { ProductionTranslator } from '../production/production-summary';

const STATUS_TONE: Record<Status, OpsTone> = {
  live: 'positive',
  waiting_for_prod_sync: 'warning',
  waiting_for_merge: 'info',
  in_progress: 'info',
  planned: 'neutral',
};

interface Props {
  track: RoadmapTrackView;
  t: ProductionTranslator;
  productionT: ProductionTranslator;
}

export function RoadmapTrack({ productionT, t, track }: Props) {
  return (
    <OpsSection
      count={track.rows.length}
      flush
      id={`roadmap-${track.id}`}
      title={track.name}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.deliverable')}</TableHead>
            <TableHead>{t('columns.status')}</TableHead>
            <TableHead className="hidden md:table-cell">
              {t('columns.prs')}
            </TableHead>
            <TableHead className="hidden lg:table-cell">
              {t('columns.production')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {track.rows.map((row) => (
            <Row key={row.id} productionT={productionT} row={row} t={t} />
          ))}
        </TableBody>
      </Table>
    </OpsSection>
  );
}

function Row({
  productionT,
  row,
  t,
}: {
  row: RoadmapRow;
  t: ProductionTranslator;
  productionT: ProductionTranslator;
}) {
  const blocker = row.blocker ? blockerText(row.blocker, t, productionT) : null;
  const evidence = <Evidence row={row} />;
  const production = <Production productionT={productionT} row={row} />;
  return (
    <TableRow>
      <TableCell className="max-w-md py-2 align-top">
        <div className="font-medium text-sm">{row.title}</div>
        <div className="text-muted-foreground text-xs">
          {row.milestoneTitle}
        </div>
        {blocker ? (
          <div className={cn('mt-1 text-xs', opsToneClasses.warning.text)}>
            {blocker}
          </div>
        ) : null}
        <div className="mt-1 space-y-1 md:hidden">{evidence}</div>
        <div className="mt-1 lg:hidden">{production}</div>
      </TableCell>
      <TableCell className="py-2 align-top">
        <StatusPill tone={STATUS_TONE[row.status]}>
          {t(`status.${row.status}`)}
        </StatusPill>
      </TableCell>
      <TableCell className="hidden py-2 align-top md:table-cell">
        {evidence}
      </TableCell>
      <TableCell className="hidden py-2 align-top lg:table-cell">
        {production}
      </TableCell>
    </TableRow>
  );
}

function Evidence({ row }: { row: RoadmapRow }) {
  if (row.prs.length === 0 && row.commits.length === 0)
    return <span className="text-muted-foreground text-xs">—</span>;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {row.prs.map((pr) => (
        <a
          className="underline-offset-4 hover:underline"
          href={pr.url}
          key={pr.number}
          rel="noreferrer"
          target="_blank"
          title={pr.title}
        >
          #{pr.number}
          {pr.author ? (
            <span className="text-muted-foreground"> · {pr.author}</span>
          ) : null}
        </a>
      ))}
      {row.commits.map((sha) => (
        <a
          className="font-mono underline-offset-4 hover:underline"
          href={`https://github.com/tutur3u/platform/commit/${sha}`}
          key={sha}
          rel="noreferrer"
          target="_blank"
        >
          {shortSha(sha)}
        </a>
      ))}
    </div>
  );
}

function Production({
  productionT,
  row,
}: {
  row: RoadmapRow;
  productionT: ProductionTranslator;
}) {
  if (!row.project)
    return (
      <span className="text-muted-foreground text-xs">{row.app ?? '—'}</span>
    );
  const chip = projectChip(row.project);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span>{row.project.name}</span>
      <StatusPill tone={chip.tone}>
        {productionT(`state.${chip.key}`)}
      </StatusPill>
    </div>
  );
}

function blockerText(
  blocker: Blocker,
  t: ProductionTranslator,
  productionT: ProductionTranslator
) {
  switch (blocker.kind) {
    case 'deploy_path': {
      const path = productionT(`path.${blocker.path.category}`);
      return blocker.path.reason
        ? t('blocker.deploy_path_reason', {
            path,
            reason: productionT(`path_reason.${blocker.path.reason}`),
          })
        : t('blocker.deploy_path', { path });
    }
    case 'not_deployed':
    case 'deploy_unverified':
    case 'draft':
    case 'awaiting_review':
      return t(`blocker.${blocker.kind}`);
    default: {
      const exhaustive: never = blocker;
      return exhaustive;
    }
  }
}
