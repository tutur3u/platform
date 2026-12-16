'use client';

import type {
  DeploymentAuthor,
  DeploymentRow,
  DeploymentRowStatus,
} from '@tuturuuu/internal-api/infrastructure';
import {
  ChevronDown,
  GitBranch,
  GitCommitHorizontal,
  RotateCcw,
} from '@tuturuuu/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { FeedDetails } from './feed-details';
import {
  formatDuration,
  isInFlight,
  type StatusTone,
  shortSha,
  statusTone,
} from './feed-filters';
import { Elapsed } from './feed-timing';

const DOT: Record<StatusTone, string> = {
  success: 'bg-success',
  danger: 'bg-destructive',
  building: 'bg-warning motion-safe:animate-pulse',
  info: 'bg-info',
  muted: 'bg-muted-foreground/50',
};

export function FeedStatus({
  status,
  durationMs,
  live = false,
  inFlightFrom = null,
}: {
  status: DeploymentRowStatus;
  durationMs: number | null;
  /** A provider readback showed this version serving 100% of traffic. */
  live?: boolean;
  /** Trigger time of a queued or building row: shows a ticking counter. */
  inFlightFrom?: number | null;
}) {
  const t = useTranslations('deployments.feed');
  const duration = formatDuration(durationMs);
  // Deployed rows are muted until a readback confirms them live.
  const tone = status === 'ready' && !live ? 'info' : statusTone(status);
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm">
      <span
        aria-hidden
        className={cn('size-2 shrink-0 rounded-full', DOT[tone])}
      />
      <span className="font-medium">
        {status === 'ready' && live ? t('live') : t(`statuses.${status}`)}
      </span>
      {inFlightFrom !== null ? (
        <span className="text-muted-foreground">
          <Elapsed from={inFlightFrom} />
        </span>
      ) : (
        duration && (
          <span className="text-muted-foreground tabular-nums">{duration}</span>
        )
      )}
    </span>
  );
}

export function FeedAuthor({ author }: { author: DeploymentAuthor | null }) {
  if (!author) return null;
  return (
    <Avatar className="size-6" title={author.login}>
      {author.avatarUrl && (
        <AvatarImage src={author.avatarUrl} alt={author.login} />
      )}
      <AvatarFallback>{author.login.slice(0, 2).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

function FeedReference({ row }: { row: DeploymentRow }) {
  const t = useTranslations('deployments.feed');
  if (row.redeployOf) {
    const sha = shortSha(row.redeployOf.sha) ?? row.redeployOf.id.slice(0, 8);
    return (
      <span className="inline-flex min-w-0 items-center gap-1">
        <RotateCcw className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">
          {t(row.kind === 'promotion' ? 'promotion_of' : 'redeploy_of', {
            sha,
          })}
        </span>
      </span>
    );
  }
  const sha = shortSha(row.sha);
  if (!sha) return null;
  return (
    <span className="inline-flex items-center gap-1 font-mono">
      <GitCommitHorizontal className="size-3.5 shrink-0" aria-hidden />
      {sha}
    </span>
  );
}

export function FeedRow({
  row,
  expanded,
  onToggle,
}: {
  row: DeploymentRow;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('deployments.feed');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const created = new Date(row.createdAt);
  const detailsId = `deployment-${row.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

  return (
    <li className="group">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={onToggle}
        className="grid w-full grid-cols-1 gap-x-4 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none md:grid-cols-12 md:items-center md:px-5"
      >
        <span className="flex min-w-0 items-center justify-between gap-2 md:col-span-3 md:flex-col md:items-start md:justify-center md:gap-1">
          <span className="truncate font-medium text-sm">{row.app}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <Badge variant="outline" size="sm">
              {t(`environments.${row.environment}`)}
            </Badge>
            {row.current && (
              <Badge variant="default" size="sm">
                {t('current')}
              </Badge>
            )}
          </span>
        </span>
        <span className="md:col-span-2">
          <FeedStatus
            status={row.status}
            durationMs={row.durationMs}
            live={row.current && row.confirmedLiveAt !== null}
            inFlightFrom={
              isInFlight(row) ? (row.triggeredAt ?? row.createdAt) : null
            }
          />
        </span>
        <span className="flex min-w-0 flex-col gap-1 md:col-span-5">
          <span className="truncate text-sm">
            {row.commitMessage ?? (
              <span className="text-muted-foreground">
                {t(row.sha ? 'commit_pending' : 'no_commit_message')}
              </span>
            )}
          </span>
          {row.wait && (
            <span className="truncate text-warning text-xs">
              {t('waiting_for', { reason: row.wait.reason })}{' '}
              <Elapsed from={row.wait.since} />
            </span>
          )}
          <span className="flex min-w-0 items-center gap-3 text-muted-foreground text-xs">
            <FeedReference row={row} />
            {row.branch && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <GitBranch className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{row.branch}</span>
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center justify-between gap-3 md:col-span-2 md:justify-end">
          <time
            dateTime={created.toISOString()}
            title={format.dateTime(created, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
            className="whitespace-nowrap text-muted-foreground text-xs tabular-nums"
          >
            {format.relativeTime(created, now)}
          </time>
          <span className="flex items-center gap-2">
            <FeedAuthor author={row.author} />
            <ChevronDown
              aria-hidden
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform',
                expanded && 'rotate-180'
              )}
            />
          </span>
        </span>
      </button>
      {expanded && <FeedDetails id={detailsId} row={row} />}
    </li>
  );
}
