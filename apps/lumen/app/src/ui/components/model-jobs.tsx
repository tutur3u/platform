import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, CircleSlash, Cloud, Laptop, MessagesSquare, Mic, Network, RefreshCw, WandSparkles, Waypoints, Zap } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { cloudModel, cloudProvider } from '../../embeddings/cloud-models';
import { GEMMA } from '../../embeddings/gemma-config';
import { isLoopbackBaseURL, type ModelPurpose, NO_MODEL } from '../../local-ai/catalog';
import { standalone } from '../../standalone';
import { type SpeechModel, speechModel } from '../../voice/local-catalog';
import { LIVE_MODEL, TRANSCRIBE_MODEL } from '../../voice/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { modelTitle, readableModel, sameModel } from '../lib/local-model-list';
import { voiceShown } from '../lib/voice-shown';
import { localProvidersQuery } from '../local-ai-api';
import { catalogQuery } from '../model-catalog-api';
import { metaQuery } from '../queries';
import { embeddingsQuery, settingsQuery, type SettingValues } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import type { ProviderInfo } from '../types';
import { useLocalSpeech } from '../voice-local-api';
import { voicePreferences } from '../voice-preferences';
import { BuiltinModelSetup } from './builtin-model-setup';
import { CloudConfirm, NextIndex } from './embedding-cloud';
import { EmbeddingOffer } from './embedding-offer';
import { Fact, IconButton } from './icon-fact';
import { IndexLine, IndexState } from './index-state';
import { useKeyRefused } from './key-access';
import { JOB_NAMES, useAssignModel } from './model-assign';
import { NextModel } from './model-job';
import { KeptModels } from './model-kept';
import { LoadedFact, UnloadButton, useLoaded } from './model-memory';
import { localStatusQuery, ModelPicker } from './model-picker';
import { ProviderMark } from './provider-mark';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { StartApp } from './start-app';

const LAST = '__last__';
const OFF = 'off';
const BUILTIN = 'builtin';
const ICONS = { generate: WandSparkles, ask: MessagesSquare, embeddings: Waypoints } as const;

/** The model behind each thing Lumen does. One row per job. `choose` opens the choice for that job at once. */
export function ModelJobs({ choose }: { choose?: string }) {
  const { t } = useI18n();
  const values = useQuery(settingsQuery).data?.values;
  const dictation = speechModel(voicePreferences().dictation);
  if (!values) return null;
  return (
    <SettingsSection id="defaults" title={t('models.inUse')}>
      <ul className="model-rows">
        <li><WritingJob job="generate" values={values} /></li>
        <li><WritingJob key={choose} job="ask" values={values} choosing={choose === 'ask'} /></li>
        <KeptModels values={values} />
        <li id="guide-embeddings"><RelatedJob values={values} /></li>
        {voiceShown() && dictation && <li><DictationJob model={dictation} /></li>}
        {voiceShown() && <li><VoiceJob /></li>}
      </ul>
    </SettingsSection>
  );
}

function JobRow({ job, icon: Icon, name, hint, children, actions }: { job: 'generate' | 'ask' | 'related' | 'dictation' | 'voice'; icon: typeof Mic; name: string; hint: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div className="model-row model-job" role="group" aria-label={name} data-job={job}>
      <div className="model-job-name"><Fact icon={Icon} tip={hint} /><span className="min-w-0">{name}</span></div>
      <div className="model-job-model model-row-name">{children}{job !== 'voice' && job !== 'dictation' && <NextModel job={job === 'related' ? 'embeddings' : job} />}</div>
      <div className="model-row-actions">{actions}</div>
    </div>
  );
}

/** Where the model lives. One in Ollama never shows up in LM Studio, so a local one names its engine. */
function Place({ provider, baseURL, linked }: { provider: ProviderInfo; baseURL?: string; linked?: boolean }) {
  const { t } = useI18n();
  if (!provider.local) return <Fact icon={Cloud} text={t('models.cloudWord')} tip={t('models.cloudState', { name: provider.label })} />;
  if (baseURL && !isLoopbackBaseURL(baseURL)) return <Fact icon={Network} text={t('models.networkWord')} tip={t('models.networkState', { host: new URL(baseURL).host })} />;
  if (linked) return <Fact icon={Network} text={t('models.linkedWord', { name: provider.label })} tip={t('models.linkedState')} />;
  return <Fact icon={Laptop} text={t('models.inEngine', { name: provider.label })} tip={t('models.hereState')} />;
}

function State({ ok, text, tip }: { ok: boolean; text: string; tip?: string }) {
  return (
    <span role="status" className="fact" data-tone={ok ? 'good' : 'warning'} title={tip}>
      {ok ? <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" /> : <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />}{text}
    </span>
  );
}

function ChangeButton({ name, open, panel, onClick }: { name: string; open: boolean; panel: string; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <Button type="button" size="sm" variant="outline" className="h-8" aria-expanded={open} aria-controls={panel} aria-label={`${t(open ? 'app.close' : 'models.change')} · ${name}`} onClick={onClick}>
      {t(open ? 'app.close' : 'models.change')}
    </Button>
  );
}

function ProviderSelect({ label, value, first, providers, disabled, onChange, children }: {
  label: string; value: string; first: { value: string; label: string }; providers: readonly ProviderInfo[]; disabled: boolean; onChange: (id: string) => void; children?: ReactNode;
}) {
  return (
    <Select disabled={disabled} value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={first.value}>{first.label}</SelectItem>
        {children}
        {providers.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={item.id} /><span className="truncate">{item.label}</span></span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Chooses a server first and saves once a model is known, so nothing half-chosen is kept. */
function useChoice(jobs: readonly ModelPurpose[], savedProvider: string, savedModel: string, providers: readonly ProviderInfo[]) {
  const [draft, setDraft] = useState<string>();
  const assign = useAssignModel();
  const providerId = draft ?? savedProvider;
  const local = useQuery(localProvidersQuery).data;
  const save = (provider: string, model: string | null) => {
    const found = model ? local?.find((item) => item.id === provider)?.models.find((item) => sameModel(model, item.id)) : undefined;
    assign.save({ provider, model, jobs }, found && { ...found, title: modelTitle(found.id, found) }, () => setDraft(undefined));
  };
  return {
    provider: providers.find((item) => item.id === providerId), providerId, saving: assign.pending, warning: assign.warning,
    model: draft === undefined || draft === savedProvider ? savedModel : '',
    start: setDraft, reset: () => setDraft(undefined), save,
  };
}

function WritingJob({ job, values, choosing = false }: { job: 'generate' | 'ask'; values: SettingValues; choosing?: boolean }) {
  const { t, language, errorMessage } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(choosing);
  const providers = (useQuery(metaQuery).data?.providers ?? []).filter((item) => job === 'generate' || item.canAnswer);
  const savedId = values[`default.${job}.provider`] ?? '';
  const savedModel = values[`default.${job}.model`] ?? '';
  const saved = providers.find((item) => item.id === savedId);
  const local = useQuery({ ...localStatusQuery(savedId), enabled: Boolean(saved?.local) }).data;
  const catalog = useQuery({ ...catalogQuery, enabled: Boolean(saved && !saved.local) }).data;
  const choice = useChoice([job], savedId, savedModel, providers);
  const test = useMutation({ mutationFn: (body: { provider: string; model: string }) => api<{ ms: number }>('/api/models/test', { method: 'POST', body }) });
  const name = t(JOB_NAMES[job]);
  const model = savedModel || (saved && !saved.local ? saved.defaultModel : '');
  const installed = local?.models.find((item) => sameModel(model, item.id));
  const missing = local?.state === 'running' && Boolean(model) && !installed;
  const ready = Boolean(saved) && !missing && (saved!.local && local ? local.state === 'running' : saved!.ready);
  // A result belongs to the model it was run with.
  const tested = test.variables?.provider === savedId && test.variables.model === model;
  const seconds = new Intl.NumberFormat(language, { style: 'unit', unit: 'second', maximumFractionDigits: 1 });
  const refused = useKeyRefused(savedId) && !missing;
  const loaded = useLoaded(saved?.local ? savedId : undefined, model);
  const none = savedId === NO_MODEL;
  const title = saved && (saved.local ? modelTitle(model, installed) : catalog?.models.find((item) => item.provider === savedId && item.model === model)?.name ?? modelTitle(model));
  return (
    <>
      <JobRow job={job} icon={ICONS[job]} name={name} hint={t(`models.jobHint.${job}`)}
        actions={<>
          {saved && <IconButton icon={Zap} label={t('models.testLabel', { name })} disabled={!ready || !model || test.isPending} onClick={() => test.mutate({ provider: savedId, model })} />}
          {loaded && <UnloadButton item={loaded} name={title ?? model} />}
          <ChangeButton name={name} open={open} panel={`${id}-panel`} onClick={() => { setOpen(!open); choice.reset(); }} />
        </>}>
        {saved ? <>
          <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={saved.id} /><span className="min-w-0 [overflow-wrap:anywhere]" title={model}>{model ? title : t('models.choose')}</span></span>
          <Place provider={saved} baseURL={local?.baseURL} linked={local?.linked} />
          {loaded && <LoadedFact item={loaded} />}
          {tested && test.isPending ? <State ok text={t('models.testing')} />
            : tested && test.error ? <State ok={false} text={errorMessage(test.error)} />
            : tested && test.data ? <State ok text={t('models.tested', { time: seconds.format(test.data.ms / 1000) })} />
            : <State ok={ready && !refused} text={t(missing ? 'models.missing' : refused ? 'keyAccess.notAllowed' : saved.checking ? 'models.checking' : ready ? 'models.ready' : 'models.notReady')}
                tip={missing || ready || saved.checking ? undefined : t(saved.local ? 'models.notReadyLocal' : 'models.notReadyCloud', { name: saved.label })} />}
        </> : none ? <Fact icon={CircleSlash} text={t('models.noneState')} tip={t(`models.noneHint.${job}`)} /> : <span className="text-muted-foreground">{t(job === 'ask' ? 'models.lastStateAsk' : 'models.lastState')}</span>}
      </JobRow>
      {choice.warning}
      {open && (
        <div id={`${id}-panel`} className="model-panel">
          <ProviderSelect label={`${name} · ${t('generate.provider')}`} value={choice.providerId || LAST} first={{ value: LAST, label: t(job === 'ask' ? 'models.notChosen' : 'settings.lastUsed') }} providers={providers} disabled={choice.saving}
            onChange={(next) => {
              const provider = providers.find((item) => item.id === next);
              if (next === NO_MODEL) choice.save(NO_MODEL, null);
              else if (!provider) choice.save('', null);
              else if (provider.defaultModel) choice.save(provider.id, provider.defaultModel);
              else choice.start(provider.id);
            }}>
            <SelectItem value={NO_MODEL}>{t('models.none')}</SelectItem>
          </ProviderSelect>
          {none && <p className="text-muted-foreground text-sm">{t(`models.noneHint.${job}`)}</p>}
          {choice.provider && <ModelPicker compact key={choice.provider.id} id={`${id}-model`} provider={choice.provider} value={choice.model} onChange={(next) => choice.save(choice.provider!.id, next)} />}
        </div>
      )}
    </>
  );
}

function RelatedJob({ values }: { values: SettingValues }) {
  const { t, errorMessage } = useI18n();
  const id = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string>();
  const known = useQuery(metaQuery).data?.providers ?? [];
  const providers = [...known.filter((item) => item.local), ...known.filter((item) => !item.local && cloudProvider(item.id))];
  const data = useQuery(embeddingsQuery).data;
  const savedId = values['embeddings.provider'] ?? OFF;
  const model = values['embeddings.model'] ?? '';
  // Lumen puts a finished index in use by itself, so the choice shown here may be an older one.
  const [inUse, inUseModel] = [data?.provider, data?.model];
  useEffect(() => { if (inUse && (inUse !== savedId || inUseModel !== model)) void client.invalidateQueries({ queryKey: ['settings'] }); }, [inUse, inUseModel]);
  const saved = providers.find((item) => item.id === savedId);
  const local = useQuery({ ...localStatusQuery(savedId), enabled: Boolean(saved?.local) }).data;
  const choice = useChoice(['embeddings'], savedId, model, providers);
  const index = useMutation({
    mutationFn: () => api<{ indexed: number; skipped: number; total: number; stopped?: boolean }>('/api/embeddings/index', { method: 'POST', body: {} }),
    // A person chose something else meanwhile, so there is nothing to tell.
    onSuccess: (result) => !result.stopped && toast.success(t('embeddings.indexed', { n: result.indexed }), {
      description: result.indexed + result.skipped < result.total ? t('embeddings.more') : undefined,
    }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => { for (const key of ['embeddings', 'related']) void client.invalidateQueries({ queryKey: [key] }); },
  });
  const name = t(JOB_NAMES.embeddings);
  const loaded = useLoaded(saved?.local ? savedId : undefined, model);
  const on = Boolean(saved) || savedId === BUILTIN;
  const indexing = index.isPending || data?.state === 'indexing';
  return (
    <>
      <JobRow job="related" icon={ICONS.embeddings} name={name} hint={t('models.jobHint.related')}
        actions={<>
          {on && <IconButton icon={RefreshCw} spin={indexing} label={t(indexing ? 'embeddings.indexing' : 'embeddings.indexNow')} onClick={() => index.mutate()}
            disabled={!model || data?.reason === 'embeddings_download_required' || data?.reason === 'embeddings_waiting' || indexing} />}
          {loaded && <UnloadButton item={loaded} name={modelTitle(model)} />}
          <ChangeButton name={name} open={open} panel={`${id}-panel`} onClick={() => { setOpen(!open); choice.reset(); }} />
        </>}>
        {on ? <>
          <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={savedId} />
            <span className="min-w-0 [overflow-wrap:anywhere]" title={model}>{model ? savedId === BUILTIN ? GEMMA.name : cloudModel(savedId, model)?.name ?? modelTitle(model, local?.models.find((item) => sameModel(model, item.id))) : t('models.choose')}</span></span>
          {saved ? <Place provider={saved} baseURL={local?.baseURL} linked={local?.linked} /> : <Fact icon={Laptop} text={t('models.inEngine', { name: 'Lumen' })} tip={t('models.hereState')} />}
          {loaded && <LoadedFact item={loaded} />}
          {data && <IndexState status={data} />}
          {(savedId === 'ollama' || savedId === 'lmstudio') && data?.reason === 'embeddings_unavailable' && local && local.state !== 'running' && isLoopbackBaseURL(local.baseURL)
            && <StartApp id={savedId} name={saved?.label ?? savedId} onStarted={() => index.mutate()} />}
        </> : <span className="text-muted-foreground">{t('models.relatedOff')}</span>}
      </JobRow>
      {on && data && <IndexLine status={data} name={name} />}
      {data?.next && <NextIndex next={data.next} />}
      {confirming && <CloudConfirm provider={confirming} model={model} onClose={() => setConfirming(undefined)} />}
      {choice.warning}
      {open && (
        <div id={`${id}-panel`} className="model-panel">
          <ProviderSelect label={`${name} · ${t('models.source')}`} value={choice.providerId} first={{ value: OFF, label: t('embeddings.off') }}
            providers={providers.map((item) => item.local ? item : { ...item, label: `${item.label} · ${t('models.cloudWord')}` })} disabled={choice.saving}
            onChange={(next) => next === OFF ? choice.save(OFF, '') : next === BUILTIN ? choice.save(BUILTIN, GEMMA.model) : cloudProvider(next) ? setConfirming(next) : choice.start(next)}>
            {!standalone && <SelectItem value={BUILTIN}>{t('local.builtinGemma')}</SelectItem>}
          </ProviderSelect>
          {cloudProvider(choice.providerId) && <Button type="button" variant="outline" className="justify-start" onClick={() => setConfirming(choice.providerId)}>{cloudModel(savedId, model)?.name ?? t('models.choose')}</Button>}
          {choice.provider?.local && <ModelPicker compact kind="embedding" key={choice.provider.id} id={`${id}-model`} provider={choice.provider} value={choice.model} onChange={(next) => choice.save(choice.provider!.id, next)} />}
        </div>
      )}
      {!standalone && savedId === BUILTIN && data?.reason === 'embeddings_download_required' && <BuiltinModelSetup selected />}
      {(saved?.id === 'ollama' || saved?.id === 'lmstudio') && <EmbeddingOffer key={saved.id} provider={{ ...saved, id: saved.id }} model={model} />}
    </>
  );
}

/** Dictation by a model on this computer. Shown once one is chosen; its download is on the Voice page. */
function DictationJob({ model }: { model: SpeechModel }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const status = useLocalSpeech().status.data;
  const ready = status?.models.some((item) => item.id === model.id && item.downloaded);
  return (
    <JobRow job="dictation" icon={Mic} name={t('voice.dictate')} hint={t('voice.dictationLocalHint')}
      actions={<Button type="button" size="sm" variant="outline" className="h-8" aria-label={`${t('models.voiceSettings')} · ${t('voice.dictate')}`} onClick={() => settings.open('conversation', 'dictation')}>{t('models.voiceSettings')}</Button>}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{model.name}</span>
      <Fact icon={Laptop} text={t('voice.onThisMac')} tip={t('models.hereState')} />
      {status && <State ok={Boolean(ready)} text={t(ready ? 'models.ready' : 'models.missing')} />}
    </JobRow>
  );
}

/** Talk, and dictation unless a model on this computer does it, run in the cloud. The Voice page has the rest. */
function VoiceJob() {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const google = useQuery(metaQuery).data?.providers.find((item) => item.id === 'google');
  const refused = useKeyRefused('google');
  return (
    <JobRow job="voice" icon={Mic} name={t('settings.tab.voice')} hint={t('models.jobHint.voice')}
      actions={<Button type="button" size="sm" variant="outline" className="h-8" onClick={() => settings.open('conversation', 'voice')}>{t('models.voiceSettings')}</Button>}>
      <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider="google" /><span title={`${LIVE_MODEL}, ${TRANSCRIBE_MODEL}`}>{readableModel(LIVE_MODEL)}</span></span>
      <Fact icon={Cloud} text={t('models.cloudWord')} tip={t('models.voiceState')} />
      {google && <State ok={google.ready && !refused} text={t(refused ? 'keyAccess.notAllowed' : google.checking ? 'models.checking' : google.ready ? 'models.ready' : 'models.needsKey')} />}
    </JobRow>
  );
}
