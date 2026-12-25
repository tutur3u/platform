import { RotateCcw, Sparkles, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useEffect, useState } from 'react';
import { same } from '../../models/alternative';
import type { FinderModel, FinderProgress, FinderResult, FinderStatus } from '../../review/types';
import { useI18n } from '../i18n';
import { clock, estimateCost, minutesLeft, sizeText } from '../lib/find-run';
import type { LocalProvider } from '../lib/local-model-list';
import { localProvidersQuery } from '../local-ai-api';
import { usd } from '../model-catalog-api';
import { useCatalogModels } from '../model-choice-api';
import type { useFindConnections } from '../suggest-api';
import { ModelFailure } from './model-failure';
import { ModelHere } from './model-here';
import { Loading } from './loading';
import { ModelActivity } from './model-job';
import { useRuns } from './model-runs';

type Finder = ReturnType<typeof useFindConnections>;

/**
 * Everything about a run in one place: what it would read and cost, how far it is, and how it ended. `alone` when there
 * is no suggestion to show, so this is all the page has to say.
 */
export function FindConnections({ finder, alone }: { finder: Finder; alone: boolean }) {
  const { t, errorMessage } = useI18n();
  const local = useQuery(localProvidersQuery).data ?? [];
  const { status, start } = finder;
  /** For the next run only. */
  const [picked, setPicked] = useState<FinderModel>();
  const at = status.data?.last?.at;
  useEffect(() => setPicked(undefined), [at]);
  const data = status.data;
  const frame = (content: ReactNode) => (
    <div className={cn('overflow-y-auto text-sm', alone ? 'grid min-h-0 flex-1 place-items-center px-4 py-10 sm:px-6' : 'shrink-0 border-b p-3')} data-find-connections={alone ? 'alone' : 'above'}>
      <div className={cn('w-full space-y-3', alone && 'max-w-xl')}>{content}</div>
    </div>
  );
  if (status.isError) return frame(<p role="alert">{errorMessage(status.error)}</p>);
  if (!data) return frame(<Loading />);
  if (data.state === 'running' || start.isPending) return frame(<Running progress={data.progress} finder={finder} alone={alone} />);
  const { last } = data;
  const model = picked ?? data.model;
  const run = (next: FinderModel) => start.mutate({ model: next, own: !same(next, data.model) });
  const failed = start.isError ? { error: start.error, model: start.variables.model } : last?.error && data.records > 0 ? { error: last.error, model: last.model } : null;
  const ended = last && (last.error || last.outcome !== 'done') && data.records > 0;
  return frame(<>
    {failed ? null : ended ? <Ended last={last} alone={alone} /> : <Ready data={{ ...data, ...((model?.place === 'cloud') !== (!data.model || data.model.place === 'cloud') && data.otherwise), model }} alone={alone} />}
    {failed ? <ModelFailure job="connect" {...failed} picked={picked} onPick={setPicked} onRun={run}
      title={!last?.error ? undefined : last.done ? t('find.partly', { done: last.done, total: last.total }) : t('find.failed')}
      says={!start.isError && last?.error === 'model_output_limit' ? t('find.ranOut') : undefined}>{last?.error && <Kept last={last} />}</ModelFailure> : <div className="flex flex-wrap items-center gap-2">
      <ModelHere job="connect" value={model} onChange={setPicked} />
      {model && data.records > 0 && <Button size="sm" onClick={() => run(model)}>
        {ended ? <RotateCcw aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{t(ended ? 'find.again' : 'find.run')}</Button>}
    </div>}
    <ModelActivity providers={local as LocalProvider[]} />
  </>);
}

const Title = ({ alone, children }: { alone: boolean; children: ReactNode }) => <h2 className={alone ? 'font-semibold text-lg' : 'font-medium'}>{children}</h2>;

/** Two figures are enough for an amount this small. */
function useMoney() {
  const { t, language } = useI18n();
  const amount = (cost: number) => usd(Number(cost.toPrecision(2)), language);
  /** What the requests cost. A price that is not known is said, never shown as nothing. */
  const spent = ({ costUsd, unpriced }: Pick<FinderProgress, 'costUsd' | 'unpriced'>) =>
    unpriced ? costUsd ? t('find.costAtLeast', { amount: amount(costUsd) }) : t('find.costUnknown') : costUsd ? amount(costUsd) : t('find.costNone');
  return { amount, spent };
}

/** What a run would do. */
function Ready({ data: { model, records, requests, chars, all, last }, alone }: { data: FinderStatus; alone: boolean }) {
  const { t } = useI18n();
  const { amount } = useMoney();
  const models = useCatalogModels(model?.place === 'cloud');
  const runs = useRuns(model);
  if (model && !records) return (
    <div className="space-y-1">
      <Title alone={alone}>{t(last ? 'find.done' : 'find.nothingNew', { done: last?.done ?? 0, found: last?.found ?? 0 })}</Title>
      <p className="text-muted-foreground">{t('find.none', { model: model.model, n: all })}</p>
      {last && <Spent last={last} />}
    </div>
  );
  const cost = model && (model.place === 'cloud' ? estimateCost(models, model, chars, requests) : 0);
  return (
    <div className="space-y-1">
      <Title alone={alone}>{t('find.title')}</Title>
      <p className="text-muted-foreground">{t('find.what')} {!model && t('find.noModel')}</p>
      {model && <p>{t(sizeText(records), { n: records, requests })} {cost === null ? t('find.estimateUnknown') : cost ? t('find.estimate', { amount: amount(cost) }) : t('find.free')} {t(`find.place.${runs(model)}`, { provider: model.label })}</p>}
    </div>
  );
}

function Spent({ last }: { last: FinderResult }) {
  const { t } = useI18n();
  const { spent } = useMoney();
  return <p className="text-muted-foreground tabular-nums">{t('find.used', { model: last.model.model, requests: last.request, time: clock(last.at - last.startedAt), cost: spent(last) })}</p>;
}

/** What a run left behind and what it cost. */
function Kept({ last }: { last: FinderResult }) {
  const { t } = useI18n();
  return <>
    <p className="text-muted-foreground">{last.done > 0 && t('find.kept', { found: last.found })} {t('find.left', { n: last.left })}</p>
    {last.request > 0 && <Spent last={last} />}
  </>;
}

/** A run that was stopped: what it read, what is left, and what it cost. */
function Ended({ last, alone }: { last: FinderResult; alone: boolean }) {
  const { t } = useI18n();
  return <div role="status" className="space-y-1"><Title alone={alone}>{t('find.cancelled', { done: last.done, total: last.total })}</Title><Kept last={last} /></div>;
}

/** The time now, once a second. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Running({ progress, finder: { cancel }, alone }: { progress: FinderProgress | null; finder: Finder; alone: boolean }) {
  const { t } = useI18n();
  const { spent } = useMoney();
  const now = useNow();
  const at = progress?.request ? progress : null;
  const says = at ? t('find.reading', { from: at.done + 1, to: Math.min(at.total, at.done + at.reading), total: at.total, request: at.request, requests: at.requests }) : t('find.preparing');
  const left = at && minutesLeft(at, now);
  return (
    <>
      <div className="space-y-1">
        <Title alone={alone}>{t('find.running')}</Title>
        <p role="status" className="tabular-nums">{says}</p>
      </div>
      <Progress value={at ? (100 * at.done) / at.total : 0} className="find-working bg-muted" aria-label={t('find.run')} aria-valuetext={says} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground tabular-nums">
          {[at && t('find.passed', { time: clock(now - at.startedAt) }), at && (left === null ? t('find.leftLater') : left < 1 ? t('find.leftLess') : t('find.leftMinutes', { n: left })),
            at && at.request > 1 && t('find.soFar', { cost: spent(at) }), at && at.found > 0 && t('find.found', { n: at.found })].filter(Boolean).join(' · ')}
        </p>
        <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          <Square aria-hidden="true" />{t(cancel.isPending ? 'find.stopping' : 'find.cancel')}</Button>
      </div>
      {alone && <p className="text-muted-foreground">{t('find.appear')}</p>}
    </>
  );
}
