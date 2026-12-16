'use client';

import type {
  TimelineAppStatus,
  TimelineCommit,
  TimelineGroup as Group,
} from '@tuturuuu/internal-api/infrastructure';
import { ChevronDown } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { formatDuration, shortSha } from '../feed-filters';
import { FeedAuthor } from '../feed-row';
import { worst } from '@/lib/deployments-feed/timeline-status';
import { AppStateChip } from './app-state-chip';
import { STATE_TONE, type StateTone } from './timeline-model';

const NODE: Record<StateTone, string> = {
  success: 'bg-success',
  info: 'bg-info',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  muted: 'bg-muted-foreground/50',
};

/** Per-app chips with the state word, so colour is never the only signal. */
export function CommitStateMatrix({ apps }: { apps: TimelineAppStatus[] }) {
  const t = useTranslations('deployments.timeline');
  return (
    <ul aria-label={t('history.apps_label')} className="flex flex-wrap gap-1.5">
      {apps.map((status) => (
        <li key={status.deploymentId} title={status.reason ?? undefined}>
          <AppStateChip state={status.state} label={status.app} />
        </li>
      ))}
    </ul>
  );
}

function CommitRow({ commit }: { commit: TimelineCommit }) {
  const t = useTranslations('deployments.timeline');
  const reasons = commit.apps.filter((status) => status.reason);
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <FeedAuthor author={commit.author} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="truncate font-medium text-sm">
            {commit.message ?? t('no_message')}
          </p>
          <p className="text-muted-foreground text-xs">
            <span className="font-mono">{shortSha(commit.sha)}</span>
            {commit.author && <> · {commit.author.login}</>}
            {' · '}
            {commit.triggerToLiveMs === null
              ? t('history.pending')
              : t('history.to_live', {
                  value: formatDuration(commit.triggerToLiveMs) ?? '',
                })}
          </p>
        </div>
      </div>
      <CommitStateMatrix apps={commit.apps} />
      {reasons.length > 0 && (
        <ul className="space-y-0.5 text-muted-foreground text-xs">
          {reasons.map((status) => (
            <li key={status.deploymentId}>
              {status.app}: {status.reason}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * One hour of history. The header names every app that is not live, with
 * its state word; expanding lists each commit with its per-app states.
 */
export function TimelineGroup({
  group,
  expanded,
  onToggle,
}: {
  group: Group;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('deployments.timeline');
  const format = useFormatter();
  const statuses = group.commits.flatMap((commit) => commit.apps);
  // Apps arrive worst first, so each commit's first status is its worst.
  const worstStatus = group.commits
    .map((commit) => commit.apps[0])
    .filter((status): status is TimelineAppStatus => Boolean(status))
    .reduce<TimelineAppStatus | null>(
      (current, status) => (current ? worst(current, status) : status),
      null
    );
  const notLive = new Map<string, TimelineAppStatus>();
  for (const status of statuses) {
    if (status.state === 'live') continue;
    const seen = notLive.get(status.app);
    notLive.set(status.app, seen ? worst(seen, status) : status);
  }
  const bodyId = `timeline-group-${group.id.replace(/[^a-z0-9-]/gi, '-')}`;
  return (
    <li className="relative grid grid-cols-[3.5rem_1fr] gap-3">
      <div className="flex flex-col items-end gap-2 pt-3">
        <time
          dateTime={new Date(group.at).toISOString()}
          className="font-mono text-muted-foreground text-xs tabular-nums"
        >
          {format.dateTime(new Date(group.at), { timeStyle: 'short' })}
        </time>
        <span
          aria-hidden
          className={cn(
            'size-2.5 rounded-full',
            NODE[worstStatus ? STATE_TONE[worstStatus.state] : 'muted']
          )}
        />
      </div>
      <div className="min-w-0 rounded-2xl border bg-card shadow-sm">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full items-start gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1 space-y-2">
            <span className="block font-medium text-sm">
              {t('history.commits', { count: group.commits.length })}
            </span>
            <span className="flex flex-wrap gap-1.5">
              {statuses.length > 0 && notLive.size === 0 ? (
                <AppStateChip state="live" label={t('history.all_apps')} />
              ) : (
                [...notLive.values()].map((status) => (
                  <AppStateChip
                    key={status.app}
                    state={status.state}
                    label={status.app}
                  />
                ))
              )}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              'mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
              expanded && 'rotate-180'
            )}
          />
        </button>
        {expanded && (
          <ol id={bodyId} className="divide-y border-t">
            {group.commits.map((commit) => (
              <CommitRow key={commit.sha} commit={commit} />
            ))}
          </ol>
        )}
      </div>
    </li>
  );
}
