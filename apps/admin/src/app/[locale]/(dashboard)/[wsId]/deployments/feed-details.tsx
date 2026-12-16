'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type DeploymentGateState,
  type DeploymentRow,
  getDeploymentRunGates,
} from '@tuturuuu/internal-api/infrastructure';
import { ExternalLink } from '@tuturuuu/icons';
import { LoadingRegion, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { shortSha } from './feed-filters';
import { FeedTiming } from './feed-timing';

const GATE_DOT: Record<DeploymentGateState, string> = {
  passed: 'bg-success',
  failed: 'bg-destructive',
  running: 'bg-warning motion-safe:animate-pulse',
  pending: 'bg-muted-foreground/50',
  skipped: 'bg-muted-foreground/30',
  canceled: 'bg-muted-foreground/50',
  unknown: 'bg-muted-foreground/30',
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="break-all text-sm">{children}</dd>
    </div>
  );
}

// Only https links render as anchors; anything else stays plain text.
function Link({ href, children }: { href: string; children: ReactNode }) {
  if (!href.startsWith('https://'))
    return <span className="text-sm">{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

function Gates({ runId }: { runId: number }) {
  const t = useTranslations('deployments.feed');
  const query = useQuery({
    queryKey: ['infrastructure', 'deployment-feed', 'gates', runId],
    queryFn: () => getDeploymentRunGates(runId),
    retry: false,
    staleTime: 30_000,
  });
  if (query.isPending)
    return (
      <LoadingRegion srLabel={t('gates_loading')}>
        <div className="space-y-2">
          <SkeletonLine className="w-48" />
          <SkeletonLine className="w-40" />
          <SkeletonLine className="w-52" />
        </div>
      </LoadingRegion>
    );
  if (query.isError || !query.data.available)
    return (
      <p className="text-muted-foreground text-sm">{t('gates_unavailable')}</p>
    );
  if (query.data.gates.length === 0)
    return <p className="text-muted-foreground text-sm">{t('gates_empty')}</p>;
  return (
    <ul className="space-y-1.5">
      {query.data.gates.map((gate, index) => (
        <li
          key={`${gate.name}-${index}`}
          className="flex min-w-0 items-center gap-2 text-sm"
        >
          <span
            aria-hidden
            className={cn('size-2 shrink-0 rounded-full', GATE_DOT[gate.state])}
          />
          <span className="truncate">{gate.name}</span>
          <span className="shrink-0 text-muted-foreground text-xs">
            {t(`gate_states.${gate.state}`)}
          </span>
        </li>
      ))}
      {query.data.truncated && (
        <li className="text-muted-foreground text-xs">
          {t('gates_truncated')}
        </li>
      )}
    </ul>
  );
}

export function FeedDetails({ id, row }: { id: string; row: DeploymentRow }) {
  const t = useTranslations('deployments.feed');
  const format = useFormatter();
  const { receipts, rollbackTarget } = row;
  const dateTime = (value: number) =>
    format.dateTime(new Date(value), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

  return (
    <div
      id={id}
      className="grid gap-6 border-t bg-muted/30 px-4 py-4 md:grid-cols-3 md:px-5"
    >
      <section className="space-y-3">
        <h3 className="font-medium text-sm">{t('details.timing')}</h3>
        <FeedTiming row={row} />
        <h3 className="pt-2 font-medium text-sm">{t('details.gates')}</h3>
        {row.runId !== null ? (
          <Gates runId={row.runId} />
        ) : (
          <p className="text-muted-foreground text-sm">{t('gates_no_run')}</p>
        )}
        {row.runUrl && <Link href={row.runUrl}>{t('details.run_logs')}</Link>}
      </section>

      <section className="space-y-3">
        <h3 className="font-medium text-sm">{t('details.rollback_target')}</h3>
        {rollbackTarget ? (
          <dl className="space-y-2">
            {rollbackTarget.sha && (
              <Fact label={t('details.commit')}>
                <span className="font-mono">
                  {shortSha(rollbackTarget.sha)}
                </span>
              </Fact>
            )}
            {rollbackTarget.versionId && (
              <Fact label={t('details.version')}>
                <span className="font-mono">{rollbackTarget.versionId}</span>
              </Fact>
            )}
            <Fact label={t('details.created')}>
              {dateTime(rollbackTarget.createdAt)}
            </Fact>
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t('no_rollback_target')}
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="font-medium text-sm">{t('details.receipts')}</h3>
        <dl className="grid grid-cols-2 gap-3">
          <Fact label={t('details.source')}>{t(`sources.${row.source}`)}</Fact>
          {row.sha && (
            <Fact label={t('details.commit')}>
              <span className="font-mono">{row.sha}</span>
            </Fact>
          )}
          {row.versionId && (
            <Fact label={t('details.version')}>
              <span className="font-mono">{row.versionId}</span>
            </Fact>
          )}
          {receipts.cloudflareScript && (
            <Fact label={t('details.worker')}>
              <span className="font-mono">{receipts.cloudflareScript}</span>
            </Fact>
          )}
          {receipts.workflow && (
            <Fact label={t('details.workflow')}>
              <span className="font-mono">{receipts.workflow}</span>
            </Fact>
          )}
          {receipts.lane && (
            <Fact label={t('details.lane')}>
              {receipts.epoch === null
                ? receipts.lane
                : t('details.lane_epoch', {
                    lane: receipts.lane,
                    epoch: receipts.epoch,
                  })}
            </Fact>
          )}
          {receipts.plan && (
            <Fact label={t('details.plan')}>
              {receipts.plan.url ? (
                <Link href={receipts.plan.url}>{receipts.plan.source}</Link>
              ) : (
                receipts.plan.source
              )}
            </Fact>
          )}
          {receipts.artifact && (
            <Fact label={t('details.artifact')}>
              <span className="font-mono">
                {receipts.artifact.kind}:{receipts.artifact.id}
              </span>
            </Fact>
          )}
          {receipts.reconciled !== null && (
            <Fact label={t('details.reconciled')}>
              {t(receipts.reconciled ? 'yes' : 'no')}
            </Fact>
          )}
          {receipts.closedBy && (
            <Fact label={t('details.closed_by')}>{receipts.closedBy}</Fact>
          )}
          {row.failureReason && (
            <Fact label={t('details.failure')}>{row.failureReason}</Fact>
          )}
          {row.url && (
            <Fact label={t('details.deployment')}>
              <Link href={row.url}>{t('details.open')}</Link>
            </Fact>
          )}
        </dl>
      </section>
    </div>
  );
}
