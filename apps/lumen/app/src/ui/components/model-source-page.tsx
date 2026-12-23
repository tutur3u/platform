import { useForm } from '@tanstack/react-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Play, RefreshCw, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useId, useState } from 'react';
import { isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import type { CatalogModel } from '../../model-catalog/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { installedModels, type LocalProvider } from '../lib/local-model-list';
import type { ModelSource } from '../lib/model-sources';
import { localProvidersQuery, modelSpeedQuery, useLocalSetup } from '../local-ai-api';
import { catalogQuery, usableModels, usePrice } from '../model-catalog-api';
import { metaQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import type { LocalProviderStatus } from '../types';
import { CatalogEmpty } from './catalog-empty';
import { IconButton } from './icon-fact';
import { KeysSection } from './keys-section';
import { filesize, LocalJobProgress } from './local-job-progress';
import { FindModel } from './model-add';
import { ModelActivity } from './model-job';
import { JOB_NAMES, useAssignModel } from './model-assign';
import { InstalledModels, UsedBadge, UseMenu } from './model-installed';
import { ModelRow } from './model-row';
import { SourceFact, useLocalState } from './model-sources';
import { SettingsSection } from './settings-section';

const SITES = { ollama: 'https://ollama.com/download', lmstudio: 'https://lmstudio.ai/download' };
const TERMS = 'https://lmstudio.ai/terms';

/** Everything about one source of models: its connection or keys, its models and, for a local one, downloads. */
export function ModelSourcePage({ source, keys }: { source: ModelSource; keys: boolean }) {
  if (source.id === 'ollama' || source.id === 'lmstudio') return <LocalSource id={source.id} />;
  return <CloudSource key={source.id} source={source} keys={keys} />;
}

function LocalSource({ id }: { id: LocalProvider['id'] }) {
  const { errorMessage } = useI18n();
  const status = useQuery(localProvidersQuery);
  const values = useQuery(settingsQuery).data?.values;
  const speeds = useQuery(modelSpeedQuery).data;
  const working = useLocalSetup(id).status.data?.job.state === 'working';
  const provider = status.data?.find((item) => item.id === id);
  if (status.error) return <p role="alert" className="text-destructive text-sm">{errorMessage(status.error)}</p>;
  if (!provider) return null;
  const running = provider.state === 'running';
  return (
    <>
      <ModelActivity providers={[provider]} />
      <Connection provider={provider} refreshing={status.isFetching} onRefresh={() => void status.refetch()} />
      <InstalledModels name={provider.label} models={installedModels([provider], values)} speeds={speeds} running={running} busy={working} />
      {running && isLoopbackBaseURL(provider.baseURL) && <FindModel provider={provider} />}
    </>
  );
}

function Connection({ provider, refreshing, onRefresh }: { provider: LocalProvider; refreshing: boolean; onRefresh: () => void }) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const setup = useLocalSetup(provider.id);
  const state = useLocalState(provider);
  const [request, setRequest] = useState<Record<string, unknown>>();
  const status = setup.status.data;
  const job = status?.job;
  const busy = setup.start.isPending || job?.state === 'working';
  const running = provider.state === 'running';
  const mac = status?.macLocation;
  const repair = mac === 'legacy';
  const failure = job?.state === 'failed' ? job.error : undefined;
  const manual = mac === 'conflict' || failure === 'local_lmstudio_applications';
  const act = (body: Record<string, unknown>) => { setRequest(body); setup.start.mutate(body); };
  // A model being downloaded or loaded is shown above, with its own progress.
  const ofModel = job?.state === 'working' ? job.progress.model : job?.state === 'failed' && job.model;
  const hidden = !job || Boolean(ofModel) || job.state === 'done' || job.state === 'idle' || (running && failure === 'local_lmstudio_enable_server') || (manual && !busy);
  const error = setup.start.error ?? setup.status.error ?? setup.cancel.error;
  const action = !running && !busy && status && mac !== 'conflict' && (
    status.installed ? <Button size="sm" variant="outline" className="h-8" onClick={() => act({ action: 'start' })}><Play aria-hidden="true" />{t('models.start')}</Button>
      : status.installerBytes ? (
        <Button size="sm" variant="outline" className="h-8" onClick={() => act({ action: 'install', consent: true })}>
          <Download aria-hidden="true" />{t(repair ? 'local.repair' : 'models.install', { size: filesize(status.installerBytes, language) })}
        </Button>
      ) : <Button asChild size="sm" variant="outline" className="h-8"><a href={SITES[provider.id]} target="_blank" rel="noreferrer">{t('local.vendorDownload', { name: provider.label })}</a></Button>
  );
  return (
    <SettingsSection id="connection" title={t('models.connection')}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-4 py-2 md:px-5">
        <SourceFact {...state} />
        <div className="flex items-center gap-1">
          {action}
          <IconButton icon={RefreshCw} spin={refreshing} disabled={refreshing} label={t('models.checkSource', { name: provider.label })}
            onClick={() => { onRefresh(); void client.invalidateQueries({ queryKey: ['local-setup', provider.id] }); }} />
        </div>
      </div>
      {!running && !busy && manual && (
        <div className="space-y-1 px-4 py-3 md:px-5 text-sm">
          <p role="alert">{t('error.local_lmstudio_applications')}</p>
          <a className="underline" href={SITES.lmstudio} target="_blank" rel="noreferrer">{t('local.vendorDownload', { name: provider.label })}</a>
        </div>
      )}
      {(!hidden || error) && (
        <div className="px-4 py-3 md:px-5">
          <LocalJobProgress name={provider.label} job={hidden ? undefined : job} error={error} onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending}
            vendorDownload={provider.id === 'lmstudio'}
            onRetry={busy ? undefined : setup.status.error ? () => void setup.status.refetch() : request ? () => setup.start.mutate(request) : undefined} />
        </div>
      )}
      <div className="space-y-3 p-4 md:px-5">
        {provider.state === 'error' && <p role="alert" className="text-destructive text-sm">{t('local.healthErrorHint', { name: provider.label, url: provider.baseURL })}</p>}
        <AddressForm provider={provider} />
        {!running && !mac && status?.installed && (
          <p className="text-muted-foreground text-sm">{t('local.startWith')} <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{provider.id === 'ollama' ? 'ollama serve' : 'lms server start'}</code></p>
        )}
        {!running && mac && !status?.installed && !manual && <p className="text-muted-foreground text-sm">{t(repair ? 'local.repairHint' : 'local.applicationsHint')}</p>}
        {provider.id === 'lmstudio' && !running && !status?.installed && <a className="text-muted-foreground text-xs underline" href={TERMS} target="_blank" rel="noreferrer">{t('local.terms')}</a>}
      </div>
    </SettingsSection>
  );
}

function AddressForm({ provider }: { provider: LocalProvider }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const id = useId();
  const form = useForm({
    defaultValues: { baseURL: provider.baseURL },
    onSubmit: async ({ value }) => {
      try {
        const updated = await api<LocalProviderStatus>(`/api/local-providers/${provider.id}`, { method: 'PUT', body: { baseURL: value.baseURL.trim() } });
        await Promise.all([['local-providers'], ['local-provider', provider.id], ['meta']].map((queryKey) => client.invalidateQueries({ queryKey })));
        form.reset({ baseURL: updated.baseURL });
        toast.success(updated.state === 'running'
          ? t(updated.models.length === 1 ? 'local.savedRunningOne' : 'local.savedRunning', { name: provider.label, n: updated.models.length })
          : t('local.saved', { name: provider.label }));
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
  });
  return (
    <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); void form.handleSubmit(); }}>
      <label htmlFor={id} className="font-medium text-sm">{t('models.address')}</label>
      <div className="flex flex-wrap gap-2">
        <form.Field name="baseURL">
          {(field) => (
            <Input id={id} value={field.state.value} spellCheck={false} placeholder={provider.defaultBaseURL} className="min-w-0 grow basis-52 font-mono text-xs"
              onChange={(event) => field.handleChange(event.target.value)} />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => [state.isDirty, state.isSubmitting] as const}>
          {([dirty, submitting]) => <Button type="submit" variant="outline" disabled={!dirty || submitting}>{t('app.save')}</Button>}
        </form.Subscribe>
      </div>
    </form>
  );
}

const SHOWN = 10;

function CloudSource({ source, keys }: { source: ModelSource; keys: boolean }) {
  const { t, language } = useI18n();
  const provider = useQuery(metaQuery).data?.providers.find((item) => item.id === source.id);
  const values = useQuery(settingsQuery).data?.values;
  const price = usePrice();
  const assign = useAssignModel();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const number = new Intl.NumberFormat(language, { notation: 'compact' });
  const known = usableModels(useQuery(catalogQuery).data, source.id);
  const roles = (model: string) => (['generate', 'ask'] as const).filter((job) => values?.[`default.${job}.provider`] === source.id
    && (values[`default.${job}.model`] || provider?.defaultModel) === model);
  // The first model, the ones in use, and those with no entry in the public list stay reachable.
  const chosen = [provider?.defaultModel, ...(['generate', 'ask'] as const).map((job) => values?.[`default.${job}.provider`] === source.id ? values[`default.${job}.model`] : undefined)];
  const models: (Pick<CatalogModel, 'model' | 'name'> & Partial<CatalogModel>)[] = [
    ...[...new Set(chosen)].flatMap((model) => model && !known.some((item) => item.model === model) ? [{ model, name: model }] : []), ...known,
  ].sort((a, b) => roles(b.model).length - roles(a.model).length || Number(b.model === provider?.defaultModel) - Number(a.model === provider?.defaultModel));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = models.filter((item) => words.every((word) => `${item.name} ${item.model}`.toLowerCase().includes(word)));
  const shown = all || words.length ? found : found.slice(0, SHOWN);
  const use = (model: string, jobs: readonly ModelPurpose[]) => assign.save({ provider: source.id, model, jobs });
  return (
    <>
      {keys && <KeysSection provider={source.id} name={source.label} />}
      <SettingsSection id="installed" title={t('models.modelsTitle', { n: models.length })} description={provider && !provider.ready && !provider.checking ? t('models.keyFirst') : undefined}>
        {models.length > SHOWN && (
          <div className="relative p-2">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('models.filterCloud')} placeholder={t('app.find')} className="h-9 pl-9" />
          </div>
        )}
        {shown.length > 0 ? (
          <ul className="model-rows">
            {shown.map((item) => {
              const used = roles(item.model);
              return (
                <ModelRow key={item.model} title={item.name} badges={used.map((job) => <UsedBadge key={job}>{t(JOB_NAMES[job])}</UsedBadge>)}
                  facts={<span className="model-cloud-facts" title={item.model}>{[item.context ? t('catalog.context', { n: number.format(item.context) }) : '', price(item)].filter(Boolean).join(' · ')}</span>}
                  actions={provider?.ready && <UseMenu name={item.name} jobs={(['generate', 'ask'] as const).filter((job) => !used.includes(job) && (job === 'generate' || provider.canAnswer))}
                    disabled={assign.pending} onUse={(jobs) => use(item.model, jobs)} />} />
              );
            })}
          </ul>
        ) : <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t('local.noMatchingModels')}</p>}
        <CatalogEmpty retry className="px-4 py-3 text-sm md:px-5" />
        {shown.length < found.length && (
          <div className="p-2"><Button type="button" size="sm" variant="ghost" className="w-full" onClick={() => setAll(true)}>{t('models.showAll', { n: found.length })}</Button></div>
        )}
      </SettingsSection>
    </>
  );
}
