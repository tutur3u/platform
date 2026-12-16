'use client';

import type {
  TimelineLane,
  TimelineLaneDeploy,
} from '@tuturuuu/internal-api/infrastructure';
import { ExternalLink } from '@tuturuuu/icons';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatDuration, shortSha } from '../feed-filters';
import { Elapsed } from '../feed-timing';
import { AppStateChip } from './app-state-chip';
import { StageStepper } from './stage-stepper';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function CommitLine({ deploy }: { deploy: TimelineLaneDeploy }) {
  const t = useTranslations('deployments.timeline');
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate">{deploy.message ?? t('no_message')}</span>
      <span className="text-muted-foreground text-xs">
        <span className="font-mono">{shortSha(deploy.sha) ?? '-'}</span>
        {deploy.author && <> · {deploy.author.login}</>}
      </span>
    </span>
  );
}

function LogsLink({ href }: { href: string | null }) {
  const t = useTranslations('deployments.timeline');
  if (!href?.startsWith('https://')) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline"
    >
      {t('logs')}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  );
}

/**
 * The five lane facts. Each always renders; a missing value is a word, not
 * a blank.
 */
export function LaneDetail({ lane }: { lane: TimelineLane }) {
  const t = useTranslations('deployments.timeline');
  const format = useFormatter();
  const at = (value: number | null) =>
    value === null
      ? t('unknown')
      : format.dateTime(new Date(value), {
          dateStyle: 'medium',
          timeStyle: 'medium',
        });
  const { live, inFlight, waiting, failed } = lane;
  const blocker = waiting ?? failed;
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      <Fact label={t('lane.live')}>
        {live ? (
          <div className="space-y-1">
            <CommitLine deploy={live} />
            <p className="text-muted-foreground text-xs">
              {live.status.state === 'live'
                ? t('lane.confirmed_at', { time: at(live.status.liveAt) })
                : t('lane.unconfirmed')}
            </p>
          </div>
        ) : (
          t('lane.nothing_live')
        )}
      </Fact>
      <Fact label={t('lane.in_flight')}>
        {inFlight ? (
          <div className="space-y-2">
            <CommitLine deploy={inFlight} />
            <StageStepper stage={inFlight.status.stage} />
            <p className="text-muted-foreground text-xs tabular-nums">
              {t('lane.triggered', { time: at(inFlight.status.triggeredAt) })}
              {inFlight.status.triggeredAt !== null && (
                <>
                  {' · '}
                  <Elapsed from={inFlight.status.triggeredAt} />
                </>
              )}
            </p>
          </div>
        ) : (
          t('lane.nothing_in_flight')
        )}
      </Fact>
      <Fact label={t('lane.blocked')}>
        {blocker ? (
          <div className="space-y-2">
            <AppStateChip state={blocker.status.state} />
            <CommitLine deploy={blocker} />
            {blocker.status.state === 'failed' && (
              <StageStepper stage={blocker.status.stage} failed />
            )}
            <p className="text-sm">
              {blocker.status.reason ??
                (blocker.status.blockedBy.length
                  ? t('lane.waits_on', {
                      apps: blocker.status.blockedBy.join(', '),
                    })
                  : t('lane.no_reason'))}
            </p>
            <LogsLink href={blocker.status.logsUrl} />
          </div>
        ) : (
          t('lane.nothing_blocked')
        )}
      </Fact>
      <Fact label={t('lane.commit_to_live')}>
        <span className="tabular-nums">
          {t('lane.medians', {
            day: formatDuration(lane.medianDayMs) ?? t('no_data'),
            week: formatDuration(lane.medianWeekMs) ?? t('no_data'),
          })}
        </span>
      </Fact>
      {lane.families.length > 0 && (
        <Fact label={t('lane.families')}>
          <span className="text-muted-foreground text-xs">
            {lane.families.join(', ')}
          </span>
        </Fact>
      )}
    </dl>
  );
}
