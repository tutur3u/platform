import { useQuery } from '@tanstack/react-query';
import { Cloud, CircleAlert, CircleCheck, CircleX, Eye, Gauge, HardDrive, Laptop, MemoryStick, MessagesSquare, Network, Waypoints, WandSparkles } from '@tuturuuu/icons/lucide';
import type { ReactNode } from 'react';
import { GEMMA } from '../../embeddings/gemma-config';
import { leastFor } from '../../local-ai/catalog';
import { type FitResult, memoryFit, type MemoryNeed, memoryNeeded } from '../../local-ai/memory-fit';
import { measuredFor } from '../../local-ai/recommendations';
import { useI18n } from '../i18n';
import { sameModel } from '../lib/local-model-list';
import { localProvidersQuery, machineQuery } from '../local-ai-api';
import { settingsQuery } from '../settings-api';
import { Fact, Facts } from './icon-fact';
import { filesize } from './local-job-progress';

const GIB_IN_GB = 1.073741824;
const FITS = { now: [CircleCheck, 'good'], tight: [CircleAlert, 'warning'], close: [CircleAlert, 'warning'], tooBig: [CircleX, 'bad'] } as const;

export interface RowModel extends Omit<MemoryNeed, 'sizeBytes'> {
  sizeBytes?: number;
  id?: string;
  vision?: boolean;
  loaded?: boolean;
}

/** Memory is counted in powers of two, so a 16 GB computer reads as 16 GB. */
export const memorySize = (bytes: number, language: string) => filesize(bytes / GIB_IN_GB, language);

export type Fit = FitResult & { word: string; why: string; /** Its share of what a model can use here. */ part: number; bar: string };

/** Memory the model that finds related records will take beside another one. Nothing once it is loaded: then it is no longer free. */
function useBesideBytes() {
  const values = useQuery(settingsQuery).data?.values;
  const providers = useQuery(localProvidersQuery).data;
  const at = values?.['embeddings.provider'];
  if (at === 'builtin') return memoryNeeded({ sizeBytes: GEMMA.artifact.bytes, kind: 'embedding' }, 0);
  const model = providers?.find((item) => item.id === at)?.models.find((item) => sameModel(values?.['embeddings.model'], item.id));
  return model?.sizeBytes && !model.loaded ? memoryNeeded({ sizeBytes: model.sizeBytes, kind: 'embedding' }, 0) : 0;
}

/** Whether a model likely fits in this computer's memory, with the figures behind the answer and what to do about it. */
export function useMemoryFit() {
  const { t, language } = useI18n();
  const machine = useQuery(machineQuery).data;
  const beside = useBesideBytes();
  const size = (bytes: number) => memorySize(bytes, language);
  return (model: RowModel, here: boolean): Fit | undefined => {
    if (!here || !machine || !model.sizeBytes) return;
    const result = memoryFit({ ...model, sizeBytes: model.sizeBytes, measured: model.id ? measuredFor(model.id) : undefined, leastBytes: model.id ? leastFor(model.id) : undefined }, machine, beside);
    const apps = new Intl.ListFormat(language).format(machine.apps.map((app) => `${app.name} (${size(app.bytes)})`));
    const values = { need: size(result.bytes), free: size(machine.freeBytes ?? machine.memoryBytes / 2), most: size(machine.usableBytes), context: new Intl.NumberFormat(language).format(result.context ?? 0), apps };
    const why = [
      t(result.fit === 'tooBig' ? 'models.fitWhy.tooBig' : 'models.fitWhy.free', values),
      result.fit === 'tight' ? t('models.fitWhy.tight') : '',
      result.fit === 'close' ? t(apps ? 'models.fitWhy.closeApps' : 'models.fitWhy.close', values) : '',
      result.context ? t('models.fitWhy.context', values) : t('models.fitWhy.estimate'),
    ];
    return { ...result, part: result.bytes / machine.usableBytes, bar: t('models.fitBar', values), word: t(`models.fit.${result.fit}`), why: why.filter(Boolean).join(' ') };
  };
}

/** What a model is for, where it runs, its size, speed and memory, as small icons. */
export function ModelFacts({ name, model, where, host, speed, slow, loaded, engine, askOnly, children }: {
  name: string; model: RowModel; where?: 'here' | 'linked' | 'network' | 'cloud'; host?: string; speed?: number;
  /** What to say about a speed that is no pleasure to wait for. */
  slow?: string;
  /** Not known to write new records well. */
  askOnly?: boolean;
  children?: ReactNode;
  /** What it holds in memory, instead of whether it would fit. */
  loaded?: ReactNode;
  /** The engine that has it. */
  engine?: string;
}) {
  const { t, language } = useI18n();
  const fitOf = useMemoryFit();
  const fit = fitOf(model, where !== 'network' && where !== 'cloud');
  const [FitIcon, tone] = fit ? FITS[fit.fit] : [MemoryStick, undefined];
  const related = model.kind === 'embedding';
  const Place = where === 'cloud' ? Cloud : where === 'network' || where === 'linked' ? Network : Laptop;
  return (
    <Facts label={t('models.factsOf', { name })}>
      {related ? <Fact first icon={Waypoints} tip={t('models.canRelated')} /> : <>
        {!askOnly && <Fact first icon={WandSparkles} tip={t('models.canGenerate')} />}
        <Fact first={askOnly} icon={MessagesSquare} text={askOnly ? t('models.askOnlyWord') : undefined} tip={t(askOnly ? 'models.askOnly' : 'models.canAsk')} />
      </>}
      {model.vision && <Fact icon={Eye} tip={t('models.canSee')} />}
      {engine && <Fact icon={Laptop} text={t('models.inEngine', { name: engine })} tip={t('models.installedIn', { name: engine })} />}
      {where && <Fact icon={Place} tip={where === 'network' ? t('models.networkState', { host: host ?? '' }) : t(where === 'linked' ? 'models.linkedState' : 'models.hereState')} />}
      {model.sizeBytes && <Fact icon={HardDrive} text={filesize(model.sizeBytes, language)} tip={t('models.sizeTip', { size: filesize(model.sizeBytes, language) })} />}
      {speed && <Fact icon={Gauge} text={t('models.speed', { n: Math.round(speed) })} tone={slow ? 'warning' : undefined} tip={slow ?? t('models.speedTip', { n: Math.round(speed) })} />}
      {/* A model in memory has already answered whether it fits. */}
      {loaded || (model.loaded ? <Fact icon={MemoryStick} tone="good" text={t('models.inMemory')} tip={t('models.inMemoryTip')} />
        : fit && <Fact icon={FitIcon} tone={tone} part={fit.part} text={fit.word} tip={`${fit.why} ${fit.bar}`} />)}
      {children}
    </Facts>
  );
}

export function ModelRow({ title, mark, badges, facts, actions, manyFacts, job }: { title: string; /** Its logo. */ mark?: ReactNode; badges?: ReactNode; facts: ReactNode; actions: ReactNode; /** They get a line of their own. */ manyFacts?: boolean; job?: ReactNode }) {
  return (
    <li>
      <div className={manyFacts ? 'model-row model-row-facts' : 'model-row'}>
        <div className="model-row-name"><span className="model-row-title">{mark}<span className="min-w-0 font-medium [overflow-wrap:anywhere]">{title}</span></span>{badges}</div>
        {facts}
        <div className="model-row-actions">{actions}</div>
        {job && <div className="model-row-job">{job}</div>}
      </div>
    </li>
  );
}
