import { useQuery } from '@tanstack/react-query';
import { RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import type { LocalJob } from '../../local-ai/jobs';
import { betterThan, findPick, measuredFor, recommend } from '../../local-ai/recommendations';
import { ApiError } from '../api';
import { readPreference, writePreference } from '../preferences';
import { settingsQuery } from '../settings-api';
import { useI18n } from '../i18n';
import { failedLoading } from '../lib/local-job';
import { installedModels, type LocalProvider, modelTitle, sameModel } from '../lib/local-model-list';
import { localProvidersQuery, machineQuery, useLocalSetup } from '../local-ai-api';
import { IconButton } from './icon-fact';
import { GuardHelp } from './model-guard-help';
import { showPart } from './settings-section';
import { type RowModel, useMemoryFit } from './model-row';

const WRITING: readonly ModelPurpose[] = ['generate', 'ask'];

/** A smaller model to use instead: an installed one with room now, tested ones first, then a pick to download, then one that only just fits. */
export function useSmallerModel(than: RowModel) {
  const providers = useQuery(localProvidersQuery).data ?? [];
  const machine = useQuery(machineQuery).data;
  const fitOf = useMemoryFit();
  const most = than.sizeBytes ?? Number.POSITIVE_INFINITY;
  if (than.kind === 'embedding' || !machine) return;
  const smaller = (model: RowModel) => (model.sizeBytes ?? most) < most;
  const fits = (model: RowModel) => model.loaded || fitOf(model, true)?.fit === 'now';
  const offered = installedModels(providers).filter((model) => model.here && model.kind !== 'embedding' && smaller(model))
    .sort((a, b) => Number(Boolean(measuredFor(b.id))) - Number(Boolean(measuredFor(a.id))) || b.sizeBytes! - a.sizeBytes!);
  const use = (model: (typeof offered)[number] | undefined) => model && { title: model.title, id: model.id, runtime: model.provider.id, installed: true };
  const ready = offered.find(fits);
  if (ready) return use(ready);
  const tight = use(offered.find((model) => fitOf(model, true)?.fit === 'tight'));
  const at = providers.find((item) => item.state === 'running' && isLoopbackBaseURL(item.baseURL));
  if (!at) return tight;
  const { best, lighter } = recommend('write', at.id, machine);
  const pick = [best, lighter].find((item) => item && smaller(item) && fits(item));
  return pick ? { title: pick.name, id: pick.id, runtime: at.id, installed: false } : tight;
}

/** Why a model was not set up, and what to do about it. */
export function LoadFailure({ provider: runtime, job, busy, onRetry, onClose }: {
  provider: LocalProvider['id']; job: Extract<LocalJob, { state: 'failed' }>; busy: boolean; onRetry?: (anyway?: boolean) => void; onClose: () => void;
}) {
  const { t, errorMessage } = useI18n();
  const { error, model: id = '' } = job;
  const provider = useQuery(localProvidersQuery).data?.find((item) => item.id === runtime);
  const found = provider?.models.find((item) => sameModel(id, item.id));
  const fit = useMemoryFit()(found ?? {}, Boolean(provider && isLoopbackBaseURL(provider.baseURL)));
  const memory = error === 'local_memory' || error === 'local_memory_likely' || (error === 'local_load_failed' && fit !== undefined && fit.fit !== 'now');
  const smaller = useSmallerModel(found ?? {});
  const other = useLocalSetup(smaller?.runtime ?? runtime);
  const start = () => other.start.mutate(smaller!.installed
    ? { action: 'use', model: smaller!.id, purposes: WRITING }
    : { action: 'pull', consent: true, setup: true, model: smaller!.id, purposes: WRITING }, { onSuccess: onClose, onError: (problem) => toast.error(errorMessage(problem)) });
  return (
    <div role="alert" className="model-failure">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{t(failedLoading(error) ? 'models.failed' : 'jobs.failed', { name: modelTitle(id, found, runtime) })}</p>
        {error === 'local_guard' ? <GuardHelp provider={runtime} model={id} busy={busy} onRetry={onRetry} onDone={onClose} />
          : <p>{memory ? `${t(fit?.fit === 'tooBig' ? 'models.causeBig' : error === 'local_memory' ? 'models.causeMemory' : 'models.causeLikely')} ${fit?.why ?? t('models.closeOrSmaller')}` : errorMessage(new ApiError(error))}</p>}
        {job.purposes && <p className="text-muted-foreground">{t('models.keptBefore')}</p>}
        {error !== 'local_guard' && (onRetry || (memory && smaller)) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {onRetry && <Button type="button" size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => onRetry()}><RotateCcw aria-hidden="true" />{t('app.retry')}</Button>}
            {memory && smaller && (
              <Button type="button" size="sm" variant="outline" className="h-8 max-w-full whitespace-normal" disabled={other.start.isPending} onClick={start}>
                {t(smaller.installed ? 'models.useSmaller' : 'models.setUpSmaller', { name: smaller.title })}
              </Button>
            )}
          </div>
        )}
      </div>
      <IconButton icon={X} label={t('models.dismiss')} onClick={onClose} />
    </div>
  );
}

const DISMISSED = 'lumen.betterModel';

/** One line when our test shows a clearly better model for Ask that suits this computer. It only points to it. */
export function BetterModel({ providers }: { providers: readonly LocalProvider[] }) {
  const { t } = useI18n();
  const machine = useQuery(machineQuery).data;
  const values = useQuery(settingsQuery).data?.values;
  const [hidden, setHidden] = useState(() => readPreference(DISMISSED));
  const at = providers.find((item) => item.id === values?.['default.ask.provider'] && item.state === 'running' && isLoopbackBaseURL(item.baseURL));
  const current = at && findPick(at.id, values?.['default.ask.model'] ?? '');
  const better = machine && at && betterThan(current, recommend('write', at.id, machine, at.models.map((item) => item.id)).best);
  if (!better?.test || !current?.test || better.id === hidden) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p className="min-w-0 flex-1 text-muted-foreground">{t('models.better', { name: better.name, n: better.test.answers[0], total: better.test.answers[1], current: current.name, m: current.test.answers[0] })}</p>
      <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => showPart('picks')}>{t('models.betterShow')}</Button>
      <IconButton icon={X} label={t('models.dismiss')} onClick={() => { writePreference(DISMISSED, better.id); setHidden(better.id); }} />
    </div>
  );
}
