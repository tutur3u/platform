import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Cpu, Download, FlaskConical, HardDrive, MemoryStick, Search, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { filterDiscoverableModels, findInstalledModel, isLeftOut, isLoopbackBaseURL, isSafePullModelName, type ModelPurpose } from '../../local-ai/catalog';
import { diskNeeded, freeFor, hasDiskFor, ollamaFrom, ollamaMissing } from '../../local-ai/download-check';
import { kindFromName } from '../../local-ai/model-facts';
import { findPick, type ModelPick, recommend } from '../../local-ai/recommendations';
import { CHECKED_ON } from '../../local-ai/recommended-models';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { enginesQuery } from '../engines-api';
import { useI18n } from '../i18n';
import { type LocalProvider, readableModel, sameModel } from '../lib/local-model-list';
import { localJobsQuery, machineQuery, modelSpeedQuery, useLocalSetup } from '../local-ai-api';
import { loadedQuery } from '../memory-api';
import type { SettingValues } from '../settings-api';
import { useDates } from './date-text';
import { Fact, Facts } from './icon-fact';
import { filesize } from './local-job-progress';
import { UsedBadge } from './model-installed';
import { JobModelRow, useBusyWith, WaitButton } from './model-job';
import { ModelDetails } from './model-details';
import { LoadedFact } from './model-memory';
import { memorySize, ModelFacts, useMemoryFit } from './model-row';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Tokens a second. Below this, reading is faster than the model writes. */
const SLOW = 6;

/** What suits this computer, for each job. A search for anything else is on the page of each source. */
export function ModelPicks({ providers, values }: { providers: LocalProvider[]; values?: SettingValues }) {
  const { t } = useI18n();
  const machine = useQuery(machineQuery).data;
  const ready = providers.filter((item) => item.state === 'running' && isLoopbackBaseURL(item.baseURL));
  const [chosen, setChosen] = useState<RuntimeId>();
  // Coming back during a download shows the engine it runs in.
  const jobs = useQuery(localJobsQuery).data;
  const provider = ready.find((item) => item.id === chosen) ?? ready.find((item) => jobs?.[item.id]?.state === 'working') ?? ready[0];
  return (
    <SettingsSection id="picks" title={t('models.picks')} action={provider && ready.length > 1 && (
      <Select value={provider.id} onValueChange={(value) => setChosen(value as RuntimeId)}>
        <SelectTrigger className="w-40" aria-label={t('models.addTo')}><SelectValue /></SelectTrigger>
        <SelectContent>{ready.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    )}>
      <MachineLine />
      {!provider && <p className="px-4 py-3 md:px-5 text-sm">{t('models.addOff')}</p>}
      {provider ? <ReadyPicks key={provider.id} provider={provider} values={values} />
        : <Recommended runtime={machine?.platform === 'darwin' && machine.arch === 'arm64' ? 'lmstudio' : 'ollama'} values={values} />}
    </SettingsSection>
  );
}

/** Starts a download or puts an installed model to work, and says so when that is refused. */
function useStart(provider: LocalProvider) {
  const { errorMessage } = useI18n();
  const setup = useLocalSetup(provider.id);
  return {
    waitsFor: useBusyWith(provider.id),
    start: (body: Record<string, unknown>) => setup.start.mutate(body, { onError: (error) => toast.error(errorMessage(error)) }),
  };
}

function ReadyPicks({ provider, values }: { provider: LocalProvider; values?: SettingValues }) {
  return <Recommended runtime={provider.id} provider={provider} values={values} {...useStart(provider)} />;
}

/** The figures the recommendation goes by. They are read for this screen and go nowhere else. */
function MachineLine() {
  const { t, language } = useI18n();
  const machine = useQuery(machineQuery).data;
  if (!machine) return null;
  const size = (bytes: number) => memorySize(bytes, language);
  const { memoryBytes, freeBytes, usableBytes, diskFreeBytes } = machine;
  const disk = diskFreeBytes === undefined ? undefined : t('models.machineDisk', { free: filesize(diskFreeBytes, language) });
  return (
    <div className="px-3.5 py-2 md:px-4.5">
      <Facts label={t('hardware.computer')}>
        <Fact first icon={Cpu} text={machine.chip ?? machine.arch} tip={t('models.machinePrivate')} />
        <Fact icon={MemoryStick} part={freeBytes === undefined ? undefined : 1 - freeBytes / memoryBytes}
          text={freeBytes === undefined ? size(memoryBytes) : t('models.machineFreeOf', { free: size(freeBytes), memory: size(memoryBytes) })}
          tip={[t('models.machineMemory', { memory: size(memoryBytes), usable: size(usableBytes) }), freeBytes === undefined ? '' : t('models.machineFree', { free: size(freeBytes) })].filter(Boolean).join(', ')} />
        {disk && <Fact icon={HardDrive} text={disk} tip={disk} />}
      </Facts>
    </div>
  );
}

/** The version of Ollama that runs now, for the models that need a newer one. */
const useOllamaVersion = (runtime: RuntimeId) => useQuery({ ...enginesQuery, enabled: runtime === 'ollama' }).data?.find((item) => item.id === 'ollama')?.version;

/** What stands in the way of a download on this computer, said before it starts. */
function useObstacle(runtime: RuntimeId) {
  const { t, language } = useI18n();
  const machine = useQuery(machineQuery).data;
  const version = useOllamaVersion(runtime);
  return (id: string, sizeBytes?: number) => {
    const wanted = ollamaMissing(runtime, id, version);
    if (wanted) return { text: t('models.needsOllama', { version: wanted }), tip: t('models.needsOllamaTip', { version: wanted }) };
    const free = machine && freeFor(runtime, machine);
    if (!sizeBytes || free === undefined || hasDiskFor(sizeBytes, free)) return;
    const values = { need: filesize(diskNeeded(sizeBytes), language), free: filesize(free, language) };
    return { text: t('models.needsDisk', values), tip: t('models.needsDiskTip', values) };
  };
}

/** How a model did in Lumen's own test, or that it has not been tested. */
function TestFacts({ test, runtime }: { test: ModelPick['test']; runtime: RuntimeId }) {
  const { t } = useI18n();
  if (!test) return <Fact icon={FlaskConical} text={t('models.notTested')} tip={t('models.untested')} />;
  const [n, total] = test.answers;
  return <>
    <Fact icon={ClipboardCheck} part={n / total} text={`${n}/${total}`} tip={t('models.score', { n, total })} />
    {runtime !== 'lmstudio' && <Fact icon={FlaskConical} text={t('models.notTestedIn', { name: 'Ollama' })} tip={t('models.otherBuild')} />}
  </>;
}

/** One best and one lighter model for each job, and one that answers well but starts slowly. The choice goes by the computer, not by what is free right now. */
function Recommended({ runtime, provider, values, waitsFor, start: onStart }: {
  runtime: RuntimeId; provider?: LocalProvider; values?: SettingValues; waitsFor?: string; start?: (body: Record<string, unknown>) => void;
}) {
  const { t, language } = useI18n();
  const machine = useQuery(machineQuery).data;
  const version = useOllamaVersion(runtime);
  const speeds = useQuery(modelSpeedQuery).data;
  const fitOf = useMemoryFit();
  const inMemory = useQuery(loadedQuery).data;
  const loadedOf = (id?: string) => {
    const item = id && inMemory?.find((other) => other.provider === runtime && sameModel(other.model, id));
    return item && <LoadedFact item={item} />;
  };
  const { exact } = useDates();
  const seconds = new Intl.NumberFormat(language, { style: 'unit', unit: 'second', maximumFractionDigits: 1 });
  if (!machine) return null;
  const used = (id: string, jobs: readonly ModelPurpose[]) => jobs.every((job) => {
    const prefix = job === 'embeddings' ? job : `default.${job}` as const;
    return values?.[`${prefix}.provider`] === runtime && sameModel(values[`${prefix}.model`], id);
  });
  return (['write', 'related'] as const).map((job) => {
    const picks = recommend(job, runtime, machine, provider?.models.map((item) => item.id), version);
    const row = (pick: ModelPick, kind: 'best' | 'lighter' | 'slow') => {
      const best = kind === 'best';
      const installed = provider && findInstalledModel(runtime, provider.models, pick.id);
      const purposes = pick.jobs, test = pick.test, speed = installed && speeds?.get(`${runtime}/${installed.id}`);
      const model = { id: pick.id, sizeBytes: pick.sizeBytes, context: pick.context, kind: job === 'related' ? 'embedding' as const : 'chat' as const };
      const setup = pick.context && runtime === 'lmstudio'
        ? t(pick.reasoning === 'low' ? 'models.setupLow' : 'models.setupOff', { context: new Intl.NumberFormat(language).format(pick.context) }) : '';
      return (
        <JobModelRow key={pick.id} provider={runtime} ids={[pick.id, installed?.id]} installed={Boolean(installed)} title={pick.name}
          badges={<Badge variant={best ? 'default' : 'secondary'}>{t(`models.${kind}`)}</Badge>}
          manyFacts facts={(
            <ModelFacts name={pick.name} model={model} engine={installed && provider?.label} loaded={loadedOf(installed?.id)} askOnly={job === 'write' && !purposes.includes('generate')}
              speed={speed || undefined} slow={speed && speed < SLOW ? t(best && picks.lighter ? 'models.slowHere' : 'models.speedTip', { n: Math.round(speed) }) : undefined}>
              <TestFacts test={test} runtime={runtime} />
              {/* Background understanding has no setting of its own, so its weak spots are said here. */}
              {test && test.background[0] < test.background[1] && <Fact icon={TriangleAlert} tone="warning" text={t('models.backgroundWeak')} tip={t('models.backgroundTip', { n: test.background[0], total: test.background[1] })} />}
            </ModelFacts>
          )}
          actions={(working) => <>
            {working ? null : used(installed?.id ?? pick.id, purposes) ? <UsedBadge>{t('local.inUse')}</UsedBadge> : onStart && (
              <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={t(installed ? 'models.useLabel' : 'models.setUpLabel', { name: pick.name })}
                onClick={() => onStart(installed ? { action: 'use', model: installed.id, purposes } : { action: 'pull', consent: true, setup: true, model: pick.id, purposes })}>
                {!installed && <Download aria-hidden="true" />}{t(installed ? 'local.useAction' : 'models.setUp')}
              </WaitButton>
            )}
            <ModelDetails title={pick.name} id={pick.id} facts={[
              [t('models.why'), kind !== 'slow' ? t(`models.reason.${job}.${kind}`) : test && t('models.reason.slow', { time: seconds.format(test.firstWordSeconds), computer: test.on })],
              [t('models.size'), t('models.sizeTip', { size: filesize(pick.sizeBytes, language) })],
              [t('models.memory'), fitOf(model, true)?.why],
              [t('models.setup'), setup],
              ...(test ? [
                [t('models.testName'), t('models.testDetail', { n: test.answers[0], total: test.answers[1], vi: test.vietnamese[0], viTotal: test.vietnamese[1], date: exact(test.date) })],
                [t('models.speedName'), t('models.firstWord', { time: seconds.format(test.firstWordSeconds), computer: test.on })],
                [t('models.background'), t('models.backgroundResult', { n: test.background[0], total: test.background[1] })],
              ] as const : []),
              [t('models.list'), t('models.checkedOn', { date: exact(CHECKED_ON) })],
            ]} />
          </>} />
      );
    };
    return (
      <section key={job} aria-labelledby={`pick-${job}`}>
        <h4 id={`pick-${job}`} className="model-group-name">{t(`models.pickFor.${job}`)}</h4>
        {picks.none ? <p className="px-4 py-2 md:px-5 text-muted-foreground text-sm">{t(`models.noPick.${picks.none}`)}</p>
          : <ul className="model-rows">{(['best', 'lighter', 'slow'] as const).map((kind) => picks[kind] && row(picks[kind], kind))}</ul>}
      </section>
    );
  });
}

/** Finds a model to download by name. The short list shows first; any full name can be typed. */
export function FindModel({ provider }: { provider: LocalProvider }) {
  const { t, language } = useI18n();
  const { waitsFor, start } = useStart(provider);
  const fitOf = useMemoryFit();
  const obstacleOf = useObstacle(provider.id);
  const [query, setQuery] = useState('');
  const typed = query.trim();
  const found = filterDiscoverableModels(provider.id, { query: typed }).filter((item) => typed || !findInstalledModel(provider.id, provider.models, item.id));
  // Those too big for this computer come last. The rest keep their order: tested ones first, then from small to large.
  const rows = found.map((item) => {
    const pick = findPick(provider.id, item.id);
    const model = { id: item.id, sizeBytes: item.sizeBytes, context: pick?.context, kind: item.tier === 'embeddings' ? 'embedding' as const : 'chat' as const };
    return { item, pick, model, tooBig: fitOf(model, true)?.fit === 'tooBig', obstacle: findInstalledModel(provider.id, provider.models, item.id) ? undefined : obstacleOf(item.id, item.sizeBytes) };
  }).sort((a, b) => Number(a.tooBig) - Number(b.tooBig));
  // A full name that is not in the short list can still be downloaded.
  const other = typed && isSafePullModelName(provider.id, typed) && /[:/]|\d/.test(typed) && !found.some((item) => item.id === typed) && !findInstalledModel(provider.id, provider.models, typed) ? typed : '';
  const otherObstacle = other && ollamaFrom(other) ? obstacleOf(other) : undefined;
  const button = (id: string, name: string, purpose: ModelPurpose) => findInstalledModel(provider.id, provider.models, id)
    ? <Badge variant="secondary">{t('local.installed')}</Badge>
    : (
      <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={`${t('local.downloadAction')} ${name}`}
        onClick={() => start({ action: 'pull', consent: true, model: id, purpose, use: false })}>
        <Download aria-hidden="true" />{t('local.downloadAction')}
      </WaitButton>
    );
  return (
    <SettingsSection id="downloads" title={t('models.download')}>
      <div className="relative p-2">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('models.addSearch')} spellCheck={false} maxLength={200} className="h-9 pl-9"
          placeholder={t('models.addSearchHint', { name: provider.id === 'ollama' ? 'qwen3.5:4b' : 'qwen/qwen3.5-4b' })} />
      </div>
      {(found.length > 0 || other) && (
        <ul className="model-rows">
          {rows.map(({ item, pick, model, obstacle }) => {
            return (
              <JobModelRow key={item.id} provider={provider.id} ids={[item.id]} installed={false} purpose={item.purposes[0]} title={item.name} manyFacts facts={(
                <ModelFacts name={item.name} model={model}>{model.kind === 'chat' && <TestFacts test={pick?.test} runtime={provider.id} />}{obstacle && <Fact icon={TriangleAlert} tone="warning" {...obstacle} />}</ModelFacts>
              )} actions={(working) => <>
                {!working && !obstacle && button(item.id, item.name, item.purposes[0]!)}
                <ModelDetails title={item.name} id={item.id} facts={[
                  [t('models.for'), model.kind === 'embedding' ? t('models.canRelated') : `${t('models.canGenerate')} ${t('models.canAsk')}`],
                  [t('models.size'), t('models.sizeTip', { size: filesize(item.sizeBytes, language) })],
                  [t('models.memory'), fitOf(model, true)?.why],
                ]} />
              </>} />
            );
          })}
          {other && <JobModelRow provider={provider.id} ids={[other]} installed={false} purpose={kindFromName(other) === 'embedding' ? 'embeddings' : 'ask'} title={readableModel(other)} facts={<span className="text-muted-foreground text-xs">{otherObstacle?.tip ?? t('models.unknownModel')}</span>} actions={(working) => !working && !otherObstacle && button(other, other, kindFromName(other) === 'embedding' ? 'embeddings' : 'ask')} />}
        </ul>
      )}
      {typed && !found.length && !other && <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t(isLeftOut(typed) ? 'models.addNothing' : 'models.addNone')}</p>}
    </SettingsSection>
  );
}
