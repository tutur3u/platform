import { useQuery } from '@tanstack/react-query';
import { ChevronRight, CircleAlert, CircleCheck, CircleDashed } from '@tuturuuu/icons/lucide';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { keysQuery, listedSlots } from '../keys-api';
import type { LocalProvider } from '../lib/local-model-list';
import { MODEL_SOURCES } from '../lib/model-sources';
import { machineQuery, useLocalSetup } from '../local-ai-api';
import { catalogQuery, usableModels } from '../model-catalog-api';
import { useSettingsNavigation } from '../settings-navigation';
import { type ModelPage, useModelPages } from './model-pages';
import { memorySize } from './model-row';
import { SettingsSection } from './settings-section';

const STATES = { good: CircleCheck, warning: CircleAlert, off: CircleDashed } as const;
export interface SourceState { state: keyof typeof STATES; text: string }

/** Where models come from, one row each: its state and how many models it has. The row opens its page. */
export function ModelSources({ providers, keys }: { providers: LocalProvider[]; keys: boolean }) {
  const { t } = useI18n();
  const pages = useModelPages();
  return (
    <SettingsSection id="local" title={t('models.sources')}>
      <ul className="model-rows">
        {MODEL_SOURCES.map(({ id, part }) => {
          const page = pages.find((item) => item.part === part)!;
          const provider = providers.find((item) => item.id === id);
          if (provider) return <li key={id}><LocalRow page={page} provider={provider} /></li>;
          return id !== 'ollama' && id !== 'lmstudio' && keys && <li key={id}><CloudRow page={page} id={id} /></li>;
        })}
      </ul>
    </SettingsSection>
  );
}

/** The pages about this computer. */
export function ModelTools() {
  const { t, language } = useI18n();
  const pages = useModelPages();
  const machine = useQuery(machineQuery).data;
  return (
    <SettingsSection id="computer" title={t('hardware.computer')}>
      <ul className="model-rows">
        <li><PageRow page={pages.find((item) => item.part === 'hardware')!} count={machine?.freeBytes === undefined ? '' : t('models.machineFree', { free: memorySize(machine.freeBytes, language) })}
          state={<span className="model-source-count">{machine?.chip}</span>} /></li>
        <li><PageRow page={pages.find((item) => item.part === 'engines')!} count="" state={<span className="model-source-count">{t('engines.rowHint')}</span>} /></li>
      </ul>
    </SettingsSection>
  );
}

export function SourceFact({ state, text }: SourceState) {
  const Mark = STATES[state];
  return <span role="status" className="fact" data-tone={state === 'off' ? undefined : state}><Mark aria-hidden="true" className="size-3.5 shrink-0" />{text}</span>;
}

export function useModelCount() {
  const { t } = useI18n();
  return (n: number) => t(n === 1 ? 'models.countOne' : 'models.count', { n });
}

function PageRow({ page, state, count }: { page: ModelPage; state: ReactNode; count: string }) {
  const settings = useSettingsNavigation();
  return (
    <button type="button" className="model-source" data-source={page.part} onClick={() => settings.open('models', page.part)}>
      <span className="model-source-name">{page.mark()}<span className="min-w-0">{page.label}</span></span>
      {state}
      <span className="model-source-count">{count}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** A local server's state in a few words. */
export function useLocalState(provider: LocalProvider): SourceState {
  const { t } = useI18n();
  const status = useLocalSetup(provider.id).status.data;
  const job = status?.job;
  // Downloading or loading a model is not the server's own state.
  if (provider.state !== 'running' && job?.state === 'working' && !job.progress.model) {
    return { state: 'off', text: t(status?.macLocation === 'legacy' ? 'local.repairing' : status?.installed ? 'local.starting' : 'local.installing', { name: provider.label }) };
  }
  if (provider.state === 'running') return { state: 'good', text: t('models.running') };
  if (provider.state === 'error') return { state: 'warning', text: t('local.notAnswering') };
  return { state: 'off', text: t(status?.installed === false ? 'models.notInstalled' : 'local.notRunning') };
}

function LocalRow({ page, provider }: { page: ModelPage; provider: LocalProvider }) {
  const words = useModelCount();
  return <PageRow page={page} state={<SourceFact {...useLocalState(provider)} />} count={provider.models.length ? words(provider.models.length) : ''} />;
}

function CloudRow({ page, id }: { page: ModelPage; id: string }) {
  const { t } = useI18n();
  const words = useModelCount();
  const { data, error } = useQuery(keysQuery);
  const models = usableModels(useQuery(catalogQuery).data, id);
  const provider = data?.providers.find((item) => item.name === id);
  const slots = provider ? listedSlots(provider) : [];
  const saved = slots.filter((slot) => slot.set && !slot.pending).length;
  const state: SourceState | undefined = error || data?.slots === 'damaged' || slots.some((slot) => slot.pending) ? { state: 'warning', text: t('models.keysProblem') }
    : !data ? undefined
    : !saved ? { state: 'off', text: t('models.noKeys') }
    : !provider?.active ? { state: 'warning', text: t('keys.noneActive') }
    : provider.access === 'denied' ? { state: 'warning', text: t('keyAccess.notAllowed') }
    : { state: 'good', text: saved === 1 ? t('models.keyCountOne') : t('models.keyCount', { n: saved }) };
  return <PageRow page={page} state={state ? <SourceFact {...state} /> : <span />} count={models.length ? words(models.length) : ''} />;
}
