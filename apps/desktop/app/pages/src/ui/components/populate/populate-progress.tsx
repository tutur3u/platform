import { Ban, CircleAlert, CircleCheck, CircleDashed, CircleX, LoaderCircle } from '@tuturuuu/icons/lucide';
import { Progress } from '@tuturuuu/ui/progress';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { recordTitle } from '../../lib/populate/analysis';
import type { BatchStatus, RunState } from '../../lib/populate/runner';
import { usd } from '../../model-catalog-api';
import type { Collection } from '../../types';
import { usePopulateText } from './use-populate-text';

const ICONS: Record<BatchStatus, typeof CircleCheck> = {
  pending: CircleDashed,
  running: LoaderCircle,
  done: CircleCheck,
  partial: CircleAlert,
  failed: CircleX,
  cancelled: Ban,
  skipped: CircleDashed,
};

export function PopulateProgress({ state, collections }: { state: RunState; collections: Map<string, Collection> }) {
  const { p, industry, language } = usePopulateText();
  const { collectionName, errorMessage } = useI18n();
  const total = state.batches.length;
  const finished = state.batches.filter((item) => item.status !== 'pending' && item.status !== 'running').length;
  const running = state.batches.find((item) => item.status === 'running');
  const runningFields = running ? collections.get(running.batch.collectionId)?.fields ?? [] : [];
  const current = running ? running.batch.index + 1 : Math.min(finished + 1, total);

  return (
    <div className="min-w-0 space-y-4" role="status" aria-live="polite">
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">{state.status === 'stopping' ? p('populate.stopping') : p('populate.progress', { i: current, n: total })}</span>
          <span className="text-muted-foreground tabular-nums">
            {p('populate.keptSoFar', { n: state.counts.kept })}
            {state.costUsd !== null && ` · ${p('populate.costSoFar', { amount: usd(state.costUsd, language) })}`}
          </span>
        </div>
        <Progress value={total ? (finished / total) * 100 : 0} aria-label={p('populate.progressLabel')} />
      </div>

      <ol className="grid gap-1.5 sm:grid-cols-2">
        {state.batches.map((item) => {
          const Icon = ICONS[item.status];
          const collection = collections.get(item.batch.collectionId);
          const label = p('populate.batchLabel', {
            i: item.batch.index + 1,
            industry: industry(item.batch.industry),
            dataset: collection ? collectionName(collection) : item.batch.collectionId,
          });
          return (
            <li key={item.batch.index} className="flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm" title={item.error ? errorMessage(new ApiError(item.error)) : undefined}>
              <Icon className={`size-4 shrink-0 ${item.status === 'running' ? 'animate-spin text-foreground' : item.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {item.status === 'running' ? `${item.received}/${item.batch.count}` : item.kept ? item.kept : p(`populate.status.${item.status}`)}
              </span>
            </li>
          );
        })}
      </ol>

      {running && (
        <section className="space-y-2" aria-label={p('populate.streaming')}>
          <p className="text-muted-foreground text-xs">{p('populate.streaming')}</p>
          <ul className="max-h-[28vh] space-y-1.5 overflow-y-auto">
            {state.streaming.map((data, index) => (
              <li key={index} className="animate-in fade-in truncate rounded-md bg-muted/50 px-2.5 py-1.5 text-sm">
                {recordTitle(runningFields, data) || '…'}
              </li>
            ))}
            {state.streaming.length < running.batch.count && (
              <li className="rounded-md px-2.5 py-1.5"><Skeleton className="h-4 w-2/3" /></li>
            )}
          </ul>
        </section>
      )}
    </div>
  );
}
