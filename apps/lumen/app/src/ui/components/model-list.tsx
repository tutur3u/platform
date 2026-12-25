import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, Search } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import { type ModelPick, recommend } from '../../local-ai/recommendations';
import { CHECKED_ON } from '../../local-ai/recommended-models';
import { useI18n } from '../i18n';
import { installedModels, type LocalProvider } from '../lib/local-model-list';
import { appOrder, firstModel, type HereModel, matches, modelsHere, modelsToGet, type OfferedModel, offerGroups } from '../lib/model-list';
import { useObstacle, useOllamaVersion } from '../lib/model-obstacle';
import { machineQuery, modelSpeedQuery, useLocalSetup } from '../local-ai-api';
import type { SettingValues } from '../settings-api';
import { useDates } from './date-text';
import { filesize } from './local-job-progress';
import { ModelDetails } from './model-details';
import { UsedBadge } from './model-installed';
import { JobModelRow, useBusyWith, WaitButton } from './model-job';
import { type Fit, type RowModel, useMemoryFit } from './model-row';
import { SettingsSection } from './settings-section';

const APPS = { ollama: 'Ollama', lmstudio: 'LM Studio' };
const purposesOf = (kind?: string): readonly ModelPurpose[] => kind === 'embedding' ? ['embeddings'] : ['generate', 'ask'];

/** Every local model in one list: those on this computer, then those to download, with at most two suggested first. */
export function ModelList({ providers, values }: { providers: LocalProvider[]; values?: SettingValues }) {
  const { t } = useI18n();
  const machine = useQuery(machineQuery).data;
  const fitOf = useMemoryFit();
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const [large, setLarge] = useState(false);
  const ready = providers.filter((item) => item.state === 'running' && isLoopbackBaseURL(item.baseURL));
  const apps = machine ? appOrder(machine, ready.map((item) => item.id)) : [];
  const version = useOllamaVersion(apps[0] ?? 'lmstudio');
  if (!machine) return null;
  const here = modelsHere(installedModels(ready, values));
  const offers = modelsToGet(apps, here);
  const picks = recommend('write', apps[0]!, machine, here.flatMap((item) => item.copies.map(({ id }) => id)), version);
  const picked = (['best', 'lighter'] as const).flatMap((kind) => {
    const item = picks[kind] && offers.find(({ id }) => id === picks[kind]!.id);
    return item ? [{ item, kind }] : [];
  });
  const others = offers.filter((item) => !picked.some((other) => other.item === item));
  const typed = all ? query.trim() : '';
  const shownHere = here.filter((item) => matches(typed, item.title, ...item.copies.map(({ id }) => id)));
  const found = ({ title, id }: OfferedModel) => matches(typed, title, id);
  const groups = offerGroups((all || !picked.length ? others : []).filter(found), (item) => fitOf(rowOf(item), true)?.fit === 'tooBig');
  const first = [...picked.filter(({ item }) => found(item)), ...groups.tested.map((item) => ({ item, kind: undefined }))];
  const shown = first.length + groups.untested.length + groups.large.length;
  const use = firstModel(values);
  const row = (item: OfferedModel, kind?: 'best' | 'lighter') => <OfferRow key={item.key} item={item} kind={kind} ready={ready.length > 0} use={use && item.kind === 'chat'} />;
  const largeOpen = large || typed !== '';
  return (
    <SettingsSection id="picks" title={t('models.picks')}>
      {all && (
        <div className="relative p-2">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('models.filter')} placeholder={t('app.find')} className="h-9 pl-9" />
        </div>
      )}
      {shownHere.length > 0 && (
        <section className="model-group" aria-labelledby="models-here">
          <h4 id="models-here" className="model-group-name">{t(shownHere.some(({ copies }) => copies.some(({ provider }) => provider.linked)) ? 'here.place.linked' : 'models.local')}</h4>
          <ul className="model-rows">{shownHere.map((item) => <HereRow key={item.key} item={item} />)}</ul>
        </section>
      )}
      {(first.length > 0 || picks.none) && !(typed && !first.length) && (
        <section className="model-group" aria-labelledby="models-get">
          <h4 id="models-get" className="model-group-name">{t('local.downloadAction')}</h4>
          {picks.none && !typed && <p className="px-4 pb-2 md:px-5 text-muted-foreground text-sm">{t(`models.noPick.${picks.none}`)}</p>}
          <ul className="model-rows">{first.map(({ item, kind }) => row(item, kind))}</ul>
        </section>
      )}
      {groups.untested.length > 0 && (
        <section className="model-group" aria-labelledby="models-untested">
          <h4 id="models-untested" className="model-group-name">{t('models.notTested')}</h4>
          <ul className="model-rows">{groups.untested.map((item) => row(item))}</ul>
        </section>
      )}
      {groups.large.length > 0 && (
        <section className="model-group">
          <button type="button" className="model-large" aria-expanded={largeOpen} aria-controls="models-large" onClick={() => setLarge(!largeOpen)}>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0" />{t(machine.platform === 'darwin' ? 'models.largeMac' : 'models.large', { n: groups.large.length })}
          </button>
          {largeOpen && <ul id="models-large" className="model-rows">{groups.large.map((item) => row(item))}</ul>}
        </section>
      )}
      {typed && !shown && !shownHere.length && <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t('local.noMatchingModels')}</p>}
      {!ready.length && <p className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t('models.addOff')}</p>}
      {!all && picked.length > 0 && others.length > 0 && (
        <div className="p-2"><Button type="button" size="sm" variant="ghost" className="w-full" onClick={() => setAll(true)}>{t('models.showAll', { n: offers.length })}</Button></div>
      )}
    </SettingsSection>
  );
}

const rowOf = ({ id, sizeBytes, kind, pick }: OfferedModel): RowModel => ({ id, sizeBytes, kind, context: pick?.context });

/** The first letter of a name, in the place of a logo. */
const Initial = ({ name }: { name: string }) => <span aria-hidden="true" className="model-initial">{name.charAt(0)}</span>;

/** Its size, whether it runs well here, and what it is for. What stands in the way of a download comes first. The reasons are in the details. */
function Short({ sizeBytes, fit, loaded, here, slow, obstacle, related }: { sizeBytes?: number; fit?: Fit; loaded?: boolean; here?: boolean; slow?: boolean; obstacle?: string; related: boolean }) {
  const { t, language } = useI18n();
  return (
    <span className="model-short">
      {sizeBytes && <span>{filesize(sizeBytes, language)}</span>}
      {loaded ? <span data-tone="good">{t('models.inMemory')}</span> : obstacle ? <span data-tone="warning">{obstacle}</span>
        : fit && <span data-tone={fit.fit === 'now' ? 'good' : fit.fit === 'tooBig' ? undefined : 'warning'}>{t(here && fit.fit === 'now' ? 'models.short.ready' : `models.short.${fit.fit}`)}</span>}
      {slow && <span>{t('models.slow')}</span>}
      {related && <span>{t('models.group.related')}</span>}
    </span>
  );
}

function useStart(runtime: OfferedModel['runtime']) {
  const { errorMessage } = useI18n();
  const setup = useLocalSetup(runtime);
  return { waitsFor: useBusyWith(runtime), start: (body: Record<string, unknown>) => setup.start.mutate(body, { onError: (error) => toast.error(errorMessage(error)) }) };
}

function HereRow({ item: { title, main, copies } }: { item: HereModel }) {
  const { t, language } = useI18n();
  const { waitsFor, start } = useStart(main.provider.id);
  const fit = useMemoryFit()(main, true);
  const speed = useQuery(modelSpeedQuery).data?.get(`${main.provider.id}/${main.id}`);
  const purposes = purposesOf(main.kind);
  const related = main.kind === 'embedding';
  return (
    <JobModelRow provider={main.provider.id} ids={[main.id]} installed purpose={purposes[0]} title={title} mark={<Initial name={title} />}
      facts={<Short sizeBytes={main.sizeBytes} fit={fit} loaded={main.loaded} here related={related} />}
      actions={(working) => <>
        {working ? null : purposes.every((job) => main.roles.includes(job)) ? <UsedBadge>{t('local.inUse')}</UsedBadge> : (
          <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={t('models.useLabel', { name: title })}
            onClick={() => start({ action: 'use', model: main.id, purposes })}>{t('local.useAction')}</WaitButton>
        )}
        <ModelDetails title={title} id={main.id} facts={[
          [t('models.for'), related ? t('models.canRelated') : `${t('models.canGenerate')} ${t('models.canAsk')}`],
          [t('models.source'), copies.map((copy) => APPS[copy.provider.id]).filter((name, at, names) => names.indexOf(name) === at).join(', ')],
          [t('models.build'), main.detail],
          [t('models.size'), main.sizeBytes ? filesize(main.sizeBytes, language) : undefined],
          [t('models.memory'), main.loaded ? t('models.inMemoryTip') : fit?.why],
          [t('models.speedName'), speed ? t('models.speedTip', { n: Math.round(speed) }) : undefined],
          [t('models.testName'), related || main.tested ? undefined : t('models.untested')],
        ]} />
      </>} />
  );
}

function OfferRow({ item, kind, ready, use }: { item: OfferedModel; kind?: 'best' | 'lighter'; ready: boolean; /** Puts it to work after the download, for someone who has no model yet. */ use: boolean }) {
  const { t, language } = useI18n();
  const { waitsFor, start } = useStart(item.runtime);
  const { exact } = useDates();
  const fit = useMemoryFit()(rowOf(item), true);
  const obstacle = useObstacle(item.runtime)(item.id, item.sizeBytes);
  const action = t(use ? 'models.getAndUse' : 'local.downloadAction'), purposes = purposesOf(item.kind);
  const { test }: { test?: ModelPick['test'] } = item.pick ?? {};
  const seconds = new Intl.NumberFormat(language, { style: 'unit', unit: 'second', maximumFractionDigits: 1 });
  const related = item.kind === 'embedding';
  return (
    <JobModelRow provider={item.runtime} ids={[item.id]} installed={false} purpose={purposes[0]} title={item.title} mark={<Initial name={item.title} />}
      badges={kind && <Badge variant={kind === 'best' ? 'default' : 'secondary'}>{t(`models.${kind}`)}</Badge>}
      facts={<Short sizeBytes={item.sizeBytes} fit={fit} slow={item.pick?.slow && !obstacle} obstacle={fit?.fit === 'tooBig' ? undefined : obstacle?.text} related={related} />}
      actions={(working) => <>
        {!working && ready && !obstacle && fit?.fit !== 'tooBig' && (
          <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={`${action} ${item.title}`}
            onClick={() => start({ action: 'pull', consent: true, model: item.id, ...(use ? { setup: true, purposes } : { purpose: purposes[0], use: false }) })}>
            <Download aria-hidden="true" /><span className="model-get-word">{action}</span>
          </WaitButton>
        )}
        <ModelDetails title={item.title} id={item.id} facts={[
          [t('models.why'), item.pick?.slow ? test && t('models.reason.slow', { time: seconds.format(test.firstWordSeconds), computer: test.on }) : kind && t(`models.reason.write.${kind}`)],
          [t('models.for'), related ? t('models.canRelated') : `${t('models.canGenerate')} ${t('models.canAsk')}`],
          [t('models.source'), APPS[item.runtime]],
          [t('models.size'), [filesize(item.sizeBytes, language), obstacle?.tip].filter(Boolean).join('. ')],
          [t('models.memory'), fit?.why],
          ...(test ? [
            [t('models.testName'), t('models.testDetail', { n: test.answers[0], total: test.answers[1], vi: test.vietnamese[0], viTotal: test.vietnamese[1], date: exact(test.date) }) + (item.runtime === 'lmstudio' ? '' : ` ${t('models.otherBuild')}`)],
            [t('models.speedName'), t('models.firstWord', { time: seconds.format(test.firstWordSeconds), computer: test.on })],
          ] as const : [[t('models.testName'), related ? undefined : t('models.untested')]] as const),
          [t('models.list'), t('models.checkedOn', { date: exact(CHECKED_ON) })],
        ]} />
      </>} />
  );
}
