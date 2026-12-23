import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, CircleArrowUp, Download, ExternalLink, FileBox, RefreshCw, Tag } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import { type Engine, enginesQuery, useEngineCheck, useEngineUpdate, useOpenEngine } from '../engines-api';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';
import { useSettingsNavigation } from '../settings-navigation';
import { Fact, Facts, IconButton } from './icon-fact';
import { LocalJobProgress } from './local-job-progress';
import { ModelRow } from './model-row';
import { SourceFact, type SourceState } from './model-sources';
import { ProviderMark } from './provider-mark';
import { SettingsSection } from './settings-section';

const NAMES = { ollama: 'Ollama', lmstudio: 'LM Studio', lumen: 'Lumen' };
const STATES = { running: 'good', ready: 'good', error: 'warning', stopped: 'off', missing: 'off' } as const;

/** What runs models here: whether it runs, its version and the model files it reads, only as the engine says it. */
export function EnginesPage() {
  const { t, errorMessage } = useI18n();
  const { data: engines, error, isFetching, refetch } = useQuery(enginesQuery);
  if (error) return <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>;
  if (!engines) return null;
  const studio = engines.find((item) => item.id === 'lmstudio');
  return (
    <>
      <SettingsSection id="engines" title={t('models.engines')} description={t('engines.hint')}
        action={<IconButton icon={RefreshCw} spin={isFetching} disabled={isFetching} label={t('engines.refresh')} onClick={() => void refetch()} />}>
        <ul className="model-rows">{engines.map((engine) => <EngineRow key={engine.id} engine={engine} />)}</ul>
      </SettingsSection>
      {studio?.runtimes && <Runtimes engine={studio} />}
    </>
  );
}

function EngineRow({ engine }: { engine: Engine }) {
  const { t, errorMessage } = useI18n();
  const settings = useSettingsNavigation();
  const open = useOpenEngine();
  const name = NAMES[engine.id];
  const state: SourceState = { state: STATES[engine.state], text: t(engine.id === 'lumen' ? `engines.own.${engine.state === 'ready' ? 'ready' : engine.state === 'missing' ? 'missing' : 'stopped'}` : `engines.state.${engine.state === 'ready' ? 'running' : engine.state}`) };
  const facts = (engine.version || engine.formats.length > 0) && (
    <Facts label={t('engines.factsOf', { name })}>
      {engine.version && <Fact first icon={Tag} text={engine.version} tip={t(engine.id === 'lumen' ? 'engines.ownVersion' : 'engines.version', { version: engine.version })} />}
      {engine.formats.length > 0 && <Fact first={!engine.version} icon={FileBox} text={engine.formats.join(', ')} tip={t('engines.formats', { formats: engine.formats.join(', ') })} />}
    </Facts>
  );
  return (
    <ModelRow title={name} mark={<ProviderMark provider={engine.id} />} badges={<SourceFact {...state} />} facts={facts || <span />}
      actions={engine.id !== 'lumen' && (engine.open ? (
        <Button type="button" size="sm" variant="outline" className="h-8" disabled={open.isPending} onClick={() => open.mutate(engine.id, { onError: (error) => toast.error(errorMessage(error)) })}>
          <ExternalLink aria-hidden="true" />{t('engines.open', { name })}
        </Button>
      ) : engine.state !== 'running' && (
        <Button type="button" size="sm" variant="outline" className="h-8" aria-label={`${t('engines.setUp')} · ${name}`} onClick={() => settings.open('models', engine.id)}>{t('engines.setUp')}</Button>
      ))} />
  );
}

/** The parts of LM Studio that do the work. It lists them, and updates them itself when asked. */
function Runtimes({ engine }: { engine: Engine }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const check = useEngineCheck();
  const update = useEngineUpdate();
  const setup = useLocalSetup('lmstudio');
  const job = setup.status.data?.job;
  const mine = job?.state === 'working' && job.progress.phase === 'updating';
  // A finished update shows the new versions without another press.
  const { reset } = check;
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !mine) {
      void client.invalidateQueries({ queryKey: enginesQuery.queryKey });
      if (job?.state === 'done') { reset(); toast.success(t('engines.updated')); }
    }
    was.current = mine;
  }, [client, job?.state, mine, reset, t]);
  const updates = check.data;
  const failed = check.error ?? update.error;
  const updateFailed = job?.state === 'failed' && job.error === 'local_engine_update_failed';
  const busy = check.isPending || update.isPending || job?.state === 'working';
  return (
    <SettingsSection id="runtimes" title={t('engines.runtimes')} description={t('engines.runtimesHint')}
      action={<Button type="button" size="sm" variant="outline" className="h-8" disabled={busy} aria-busy={check.isPending} onClick={() => check.mutate()}><RefreshCw aria-hidden="true" className={check.isPending ? 'motion-safe:animate-spin' : undefined} />{t(check.isPending ? 'engines.checking' : 'engines.check')}</Button>}>
      <ul className="model-rows">
        {engine.runtimes?.map((item) => {
          const next = updates?.find((other) => other.name === item.name && item.selected);
          return (
            <ModelRow key={`${item.name}@${item.version}`} title={item.name} badges={item.selected && <Fact icon={Check} tone="good" text={t('engines.used')} tip={t('engines.usedTip')} />}
              facts={(
                <Facts label={t('engines.factsOf', { name: item.name })}>
                  <Fact first icon={Tag} text={item.version} tip={t('engines.version', { version: item.version })} />
                  {next && <Fact icon={CircleArrowUp} tone="warning" text={next.to} tip={t('engines.newer', { version: next.to })} />}
                  {item.formats.length > 0 && <Fact icon={FileBox} text={item.formats.join(', ')} tip={t('engines.formats', { formats: item.formats.join(', ') })} />}
                </Facts>
              )} actions={null} />
          );
        })}
      </ul>
      {!busy && updates?.length === 0 && <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t('engines.upToDate')}</p>}
      {!busy && updates !== undefined && updates.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-5 text-sm">
          <ul role="status" aria-label={t('engines.available')} className="min-w-0 space-y-1">
            {updates.map((item) => <li key={item.name} className="flex flex-wrap items-center gap-x-1.5 tabular-nums"><span className="font-medium [overflow-wrap:anywhere]">{item.name}</span>{item.from}<ArrowRight role="img" aria-label={t('engines.to')} className="size-3.5" />{item.to}</li>)}
          </ul>
          <Button type="button" size="sm" className="h-8" onClick={() => update.mutate()}><Download aria-hidden="true" />{t('engines.update')}</Button>
        </div>
      )}
      {mine && <div className="p-3"><LocalJobProgress name="LM Studio" job={job} vendorDownload onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending} /></div>}
      {!busy && (failed || updateFailed) && <p role="alert" className="px-4 py-3 md:px-5 text-destructive text-sm">{failed ? errorMessage(failed) : t('error.local_engine_update_failed')}</p>}
    </SettingsSection>
  );
}
