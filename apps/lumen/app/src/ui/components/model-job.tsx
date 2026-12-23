import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type ComponentProps, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { GEMMA } from '../../embeddings/gemma-config';
import type { ModelPurpose } from '../../local-ai/catalog';
import type { LocalJob, Progress as JobProgress } from '../../local-ai/jobs';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { isJobOf, modelOf, percentOf, retryBody } from '../lib/local-job';
import { type LocalProvider, modelTitle, sameModel } from '../lib/local-model-list';
import { localJobsQuery, refreshAfterJob, useLocalSetup } from '../local-ai-api';
import { useSettingsNavigation } from '../settings-navigation';
import { filesize } from './local-job-progress';
import { LoadFailure } from './model-advice';
import { ModelRow } from './model-row';
import { rowColumns, rowGrid, rowInteractive, RailTip } from './sidebar-parts';

type JobKey = 'builtin' | RuntimeId;
type Working = { id: JobKey; name: string; percent?: number; progress: JobProgress };
const RUNTIMES = { ollama: 'Ollama', lmstudio: 'LM Studio' };

const nameOf = (id: JobKey, model?: string) => id === 'builtin' ? GEMMA.name : model ? modelTitle(model, undefined, id) : RUNTIMES[id];

/** A ring that fills with the download, or turns while there is nothing to count. */
export function JobRing({ percent }: { percent?: number }) {
  return percent === undefined ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> : (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="-rotate-90 size-4 shrink-0 fill-none stroke-2">
      <circle cx="8" cy="8" r="6.5" className="stroke-current opacity-25" />
      <circle cx="8" cy="8" r="6.5" pathLength={100} strokeDasharray={`${percent} 100`} strokeLinecap="round" className="stroke-current" />
    </svg>
  );
}

function useProgressWords() {
  const { t, language } = useI18n();
  const minutes = new Intl.NumberFormat(language, { style: 'unit', unit: 'minute', unitDisplay: 'long' });
  const hours = new Intl.NumberFormat(language, { style: 'unit', unit: 'hour', unitDisplay: 'long', maximumFractionDigits: 1 });
  return (progress: JobProgress) => {
    const { completed, total, phase, secondsLeft, stalled } = progress;
    const percent = percentOf(progress);
    const left = secondsLeft === undefined ? undefined : secondsLeft < 60 ? t('jobs.lastMinute')
      : t('jobs.left', { time: secondsLeft < 5_400 ? minutes.format(Math.round(secondsLeft / 60)) : hours.format(secondsLeft / 3_600) });
    return {
      percent,
      phase: t(`jobs.${phase ?? (total ? 'downloading' : 'preparing')}`),
      size: percent !== undefined && total ? t('jobs.size', { completed: filesize(completed, language), total: filesize(total, language) }) : undefined,
      left: stalled ? t('jobs.stalled') : left,
    };
  };
}

/** A download or load on its way: how far, how long still, and a way to stop it. */
export function JobBar({ name, provider, progress, title, onCancel, cancelling }: {
  name: string; provider: JobKey; progress: JobProgress; title?: boolean; onCancel: () => void; cancelling: boolean;
}) {
  const { t } = useI18n();
  const { percent, phase, size, left } = useProgressWords()(progress);
  // LM Studio goes on by itself once it has started a download.
  const stop = t(provider === 'lmstudio' && percent !== undefined ? 'local.stopWaiting' : 'app.cancel');
  return (
    <div className="model-job-bar" role="group" aria-label={`${name} · ${t('local.progress')}`}>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium">
            {percent === undefined && <JobRing />}
            <span role="status">{title ? `${name}: ${phase}` : phase}</span>
            {percent !== undefined && <span className="tabular-nums">{percent}%</span>}
          </span>
          {size && <span className="text-muted-foreground tabular-nums">{size}</span>}
          {left && <span className="text-muted-foreground tabular-nums">{left}</span>}
        </div>
        <Progress value={percent ?? (progress.phase === 'loading' || progress.phase === 'timing' || progress.phase === 'updating' ? 100 : 0)} aria-label={`${name} · ${t('local.progress')}`}
          aria-valuetext={[phase, percent === undefined ? '' : `${percent}%`, left].filter(Boolean).join(', ')} className={percent === undefined ? 'h-1.5 motion-safe:animate-pulse' : 'h-1.5'} />
      </div>
      <Button type="button" variant="outline" size="sm" className="h-8" aria-label={`${stop} · ${name}`} disabled={cancelling} onClick={onCancel}>{stop}</Button>
    </div>
  );
}

// Which engines have their job shown inside a row now, so it is not shown a second time above.
const claims = new Map<string, number>();
const listeners = new Set<() => void>();
const claim = (id: string, by: 1 | -1) => { claims.set(id, (claims.get(id) ?? 0) + by); for (const tell of listeners) tell(); };
const useShownInRow = (id: string) => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => (claims.get(id) ?? 0) > 0);

/** The download or load of this row's model, or why it failed. Empty while there is none. */
function useRowJob({ provider, ids, name, installed, purpose = 'ask' }: { provider: RuntimeId; ids: readonly (string | undefined)[]; name: string; installed: boolean; purpose?: ModelPurpose }): { busy: boolean; content: ReactNode } {
  const setup = useLocalSetup(provider);
  const job = setup.status.data?.job;
  const [hidden, setHidden] = useState<LocalJob>();
  const shown = isJobOf(job, ids) && job !== hidden;
  useLayoutEffect(() => {
    if (!shown) return;
    claim(provider, 1);
    return () => claim(provider, -1);
  }, [provider, shown]);
  if (!shown || !job) return { busy: false, content: undefined };
  if (job.state === 'working') return { busy: true, content: <JobBar name={name} provider={provider} progress={job.progress} onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending} /> };
  if (job.state !== 'failed' || !job.model) return { busy: false, content: undefined };
  return { busy: false, content: <Failure provider={provider} job={job} installed={installed} purpose={purpose} onClose={() => setHidden(job)} /> };
}

function Failure({ provider, job, installed, purpose, onClose }: { provider: RuntimeId; job: Extract<LocalJob, { state: 'failed' }>; installed: boolean; purpose: ModelPurpose; onClose: () => void }) {
  const { errorMessage } = useI18n();
  const setup = useLocalSetup(provider);
  const body = retryBody(job, installed, purpose);
  return <LoadFailure provider={provider} job={job} busy={setup.start.isPending} onClose={onClose}
    onRetry={body && ((anyway) => setup.start.mutate(anyway ? { ...body, anyway } : body, { onError: (error) => toast.error(errorMessage(error)) }))} />;
}

/** A download or load that no row on the page shows, such as a model found by its full name. */
export function ModelActivity({ providers }: { providers: readonly LocalProvider[] }) {
  return providers.map((provider) => <Activity key={provider.id} provider={provider} />);
}

function Activity({ provider }: { provider: LocalProvider }) {
  const setup = useLocalSetup(provider.id);
  const [hidden, setHidden] = useState<LocalJob>();
  const inRow = useShownInRow(provider.id);
  const job = setup.status.data?.job;
  const model = modelOf(job);
  if (!job || !model || inRow || job === hidden) return null;
  const found = provider.models.find((item) => sameModel(model, item.id));
  if (job.state === 'failed') return <Failure provider={provider.id} job={job} installed={Boolean(found)} purpose={found?.kind === 'embedding' ? 'embeddings' : 'ask'} onClose={() => setHidden(job)} />;
  if (job.state !== 'working') return null;
  return (
    <div className="rounded-lg border bg-card">
      <JobBar title name={modelTitle(model, found, provider.id)} provider={provider.id} progress={job.progress} onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending} />
    </div>
  );
}

/** A model row that shows its own download, load or failure. */
export function JobModelRow({ provider, ids, installed, purpose, actions, ...row }: Omit<ComponentProps<typeof ModelRow>, 'actions' | 'job'> & {
  provider: RuntimeId; ids: readonly (string | undefined)[]; installed: boolean; purpose?: ModelPurpose; actions: (working: boolean) => ReactNode;
}) {
  const job = useRowJob({ provider, ids, name: row.title, installed, purpose });
  return <ModelRow {...row} actions={actions(job.busy)} job={job.content} />;
}

/** A button that has to wait for another download says what it waits for, instead of only going grey. */
export function WaitButton({ waitsFor, onClick, className = '', ...props }: ComponentProps<typeof Button> & { waitsFor?: string }) {
  const { t } = useI18n();
  if (!waitsFor) return <Button type="button" onClick={onClick} className={className} {...props} />;
  return (
    <Tooltip>
      <TooltipTrigger asChild><Button type="button" data-slot="button" aria-disabled="true" className={`${className} cursor-not-allowed opacity-50`} {...props} onClick={(event) => event.preventDefault()} /></TooltipTrigger>
      <TooltipContent>{t('jobs.waits', { name: waitsFor })}</TooltipContent>
    </Tooltip>
  );
}

/** The model or program an engine is busy with, when it is busy. */
export function useBusyWith(provider: RuntimeId) {
  const setup = useLocalSetup(provider);
  const job = setup.status.data?.job;
  if (job?.state === 'working') return nameOf(provider, job.progress.model);
  return setup.start.isPending ? RUNTIMES[provider] : undefined;
}

function useWorking(): Working[] {
  const jobs = useQuery(localJobsQuery).data ?? {};
  return (Object.entries(jobs) as [JobKey, LocalJob][]).flatMap(([id, job]) => job.state === 'working' ? [{ id, name: nameOf(id, job.progress.model), percent: percentOf(job.progress), progress: job.progress }] : []);
}

/** Beside a job in "In use": the model that is on its way to take it over. */
export function NextModel({ job }: { job: ModelPurpose }) {
  const { t } = useI18n();
  const next = useWorking().find((item) => item.progress.purposes?.includes(job));
  return next && (
    <span className="fact" title={t('jobs.next', { name: next.name })}>
      <JobRing percent={next.percent} /><span>{next.name}</span>{next.percent !== undefined && <span className="tabular-nums">{next.percent}%</span>}
    </span>
  );
}

/** Where a job is shown in full. */
const placeOf = ({ id, progress }: Working) => id === 'builtin' || progress.purposes ? undefined : id;

/** Stays in view on every page while a model is on its way, and leads back to it. */
export function JobSign({ compact, className, onOpen }: { compact: boolean; className?: string; onOpen?: () => void }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const working = useWorking();
  const first = working[0];
  if (!first) return null;
  const label = t(first.percent === undefined ? 'jobs.sign' : 'jobs.signPercent', { name: first.name, percent: first.percent ?? 0 });
  return (
    <RailTip compact={compact} label={label}>
      <button type="button" data-job-sign="" className={className ?? `${rowGrid} ${rowColumns(compact)} ${rowInteractive}`} aria-label={label}
        onClick={() => { onOpen?.(); settings.open('models', placeOf(first)); }}>
        <span className="flex size-8 items-center justify-center justify-self-center"><JobRing percent={first.percent} /></span>
        {!compact && <span className="flex min-w-0 items-baseline gap-2"><span className="truncate">{first.name}</span>
          <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">{first.percent === undefined ? '' : `${first.percent}%`}{working.length > 1 ? ` +${working.length - 1}` : ''}</span></span>}
      </button>
    </RailTip>
  );
}

/** The same sign beside Models in the settings list. */
export function JobMark() {
  const { t } = useI18n();
  const first = useWorking()[0];
  return first && <span role="img" className="ml-auto" aria-label={t('jobs.sign', { name: first.name })}><JobRing percent={first.percent} /></span>;
}

/** Says when a model is ready, or was not, to someone who has left the page it was started from. */
export function JobWatcher() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const jobs = useQuery(localJobsQuery).data;
  const before = useRef<typeof jobs>(undefined);
  useEffect(() => {
    const last = before.current;
    before.current = jobs;
    for (const id of ['builtin', 'ollama', 'lmstudio'] as const) {
      const was = last?.[id], now = jobs?.[id];
      if (was?.state !== 'working' || !now || now.state === 'working') continue;
      void refreshAfterJob(client, id, now.state === 'done').catch(() => undefined);
      if (settings.tab === 'models' || now.state === 'cancelled' || now.state === 'idle') continue;
      const name = nameOf(id, was.progress.model);
      const action = { label: t('jobs.show'), onClick: () => settings.open('models', placeOf({ id, name, progress: was.progress })) };
      if (now.state === 'done') toast.success(id !== 'builtin' && !was.progress.model ? t('jobs.engineReady', { name }) : t('jobs.ready', { name, engine: id === 'builtin' ? 'Lumen' : RUNTIMES[id] }), { action });
      else toast.error(t('jobs.failed', { name }), { description: errorMessage(new ApiError(now.error)), action });
    }
  }, [client, errorMessage, jobs, settings, t]);
  return null;
}
