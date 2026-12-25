import { Check, Gauge, Search, SlidersHorizontal } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { filterInstalledModels, type ModelPurpose } from '../../local-ai/catalog';
import { useI18n } from '../i18n';
import { useSpeedCheck } from '../local-ai-api';
import type { InstalledModel } from '../lib/local-model-list';
import { IconButton } from './icon-fact';
import { filesize } from './local-job-progress';
import { LocalModelSettings } from './local-model-settings';
import { JOB_NAMES, useAssignModel } from './model-assign';
import { ModelDetails } from './model-details';
import { JobModelRow, useBusyWith, WaitButton } from './model-job';
import { LoadAgain, LoadedFact, UnloadButton, useLoaded } from './model-memory';
import { ModelFacts, useMemoryFit } from './model-row';
import { TestedFacts, TestedSettings } from './model-tested';
import { SettingsSection } from './settings-section';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import { settles } from '../lib/list-motion';

/** Groups in display order. Speech models get their own group here once Lumen can run them locally. */
const GROUPS = [
  { id: 'write', holds: (model: InstalledModel) => model.kind !== 'embedding' },
  { id: 'related', holds: (model: InstalledModel) => model.kind === 'embedding' },
] as const;

const SEARCH_FROM = 9;
export function InstalledModels({ name, models, speeds, busy, running }: { name: string; models: InstalledModel[]; speeds?: Map<string, number>; busy: boolean; running: boolean }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [configuring, setConfiguring] = useState<InstalledModel>();
  const shown = filterInstalledModels(models, query);
  return (
    <SettingsSection id="installed" title={t('models.installedTitle', { n: models.length })}>
      {models.length >= SEARCH_FROM && (
        <div className="relative p-2">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('models.filter')} placeholder={t('app.find')} className="h-9 pl-9" />
        </div>
      )}
      {models.length === 0 && <p className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t(running ? 'models.emptyRunning' : 'models.emptyOff', { name })}</p>}
      {models.length > 0 && shown.length === 0 && <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t('local.noMatchingModels')}</p>}
      {shown.length > 0 && (
        <div>
          {GROUPS.map((group) => {
            const items = shown.filter(group.holds);
            return items.length > 0 && (
              <section key={group.id} className="model-group" aria-labelledby={`models-${group.id}`}>
                <h4 id={`models-${group.id}`} className="model-group-name">{t(`models.group.${group.id}`)}</h4>
                <ul ref={settles} className="model-rows">
                  {items.map((model) => (
                    <InstalledRow key={`${model.provider.id}/${model.id}`} model={model} speed={speeds?.get(`${model.provider.id}/${model.id}`)}
                      busy={busy} onSettings={() => setConfiguring(model)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {configuring && <LocalModelSettings provider={configuring.provider} model={configuring.id} busy={busy} onClose={() => setConfiguring(undefined)} />}
    </SettingsSection>
  );
}

function InstalledRow({ model, speed, busy, onSettings }: { model: InstalledModel; speed?: number; busy: boolean; onSettings: () => void }) {
  const { t, language } = useI18n();
  const assign = useAssignModel();
  const fit = useMemoryFit()(model, model.here);
  const related = model.kind === 'embedding';
  const use = (jobs: readonly ModelPurpose[]) => assign.save({ provider: model.provider.id, model: model.id, jobs }, model);
  const number = new Intl.NumberFormat(language);
  const jobs = (['generate', 'ask'] as const).filter((job) => !model.roles.includes(job));
  const waitsFor = useBusyWith(model.provider.id);
  const loaded = useLoaded(model.provider.id, model.id);
  return (
    <JobModelRow provider={model.provider.id} ids={[model.id]} installed
      title={model.title}
      badges={related ? model.roles.includes('embeddings') && <UsedBadge>{t('models.usedForRelated')}</UsedBadge>
        : model.roles.filter((role) => role !== 'embeddings').map((role) => <UsedBadge key={role}>{t(JOB_NAMES[role])}</UsedBadge>)}
      facts={<ModelFacts name={model.title} model={model} loaded={loaded && <LoadedFact item={loaded} />} speed={speed} where={!model.here ? 'network' : model.provider.linked ? 'linked' : 'here'} host={new URL(model.provider.baseURL).host}>{model.tested && <TestedFacts tested={model.tested} />}</ModelFacts>}
      actions={(working) => <>
        {assign.warning}
        {/* With a length of their own, loading again would change nothing. */}
        {!working && loaded && !loaded.lumenContext && model.tested?.shortContext && model.tested.settings !== 'own' && <LoadAgain provider={model.provider.id} model={model.id} context={model.tested.context} name={model.title} />}
        {!working && loaded && <UnloadButton item={loaded} name={model.title} />}
        {working ? null : related ? !model.roles.includes('embeddings') && (
          <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} disabled={assign.pending} aria-label={t('models.useRelatedLabel', { name: model.title })} onClick={() => use(['embeddings'])}>{t('models.useRelated')}</WaitButton>
        ) : <UseMenu name={model.title} jobs={jobs} waitsFor={waitsFor} disabled={assign.pending} onUse={use} />}
        {!related && <IconButton icon={SlidersHorizontal} label={t('model.settingsFor', { model: model.title })} onClick={onSettings} />}
        <ModelDetails title={model.title} id={model.id} facts={[
          [t('models.for'), related ? t('models.canRelated') : [t('models.canGenerate'), t('models.canAsk'), ...(model.vision ? [t('models.canSee')] : [])].join(' ')],
          [t('models.source'), `${model.provider.label} · ${!model.here ? new URL(model.provider.baseURL).host : t(model.provider.linked ? 'here.place.linked' : 'models.here')}`],
          [t('models.build'), model.detail],
          [t('models.size'), model.sizeBytes ? filesize(model.sizeBytes, language) : undefined],
          [t('models.memory'), model.loaded ? t('models.inMemoryTip') : fit?.why],
          [t('models.speedName'), speed ? t('models.speedTip', { n: Math.round(speed) }) : t('models.notMeasured')],
          [t('model.contextLength'), model.maxContext ? t('models.contextUpTo', { n: number.format(model.maxContext) }) : undefined],
        ]}>
          {model.tested && <TestedSettings provider={model.provider.id} model={model.id} tested={model.tested} busy={Boolean(waitsFor)} />}
          {/* Not where checking would load a model that has no room. */}
          {!related && (model.loaded || fit?.fit === 'now' || fit?.fit === 'tight') && <SpeedCheck provider={model.provider.id} model={model.id} timed={Boolean(speed)} busy={busy} />}
        </ModelDetails>
      </>}
    />
  );
}

/** Puts a model to work for writing, for answers, or for both. */
export function UseMenu({ name, jobs, disabled, waitsFor, onUse }: { name: string; jobs: readonly ('generate' | 'ask')[]; disabled: boolean; waitsFor?: string; onUse: (jobs: readonly ModelPurpose[]) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // The shared menu stays open until it is told to close.
  const use = (chosen: readonly ModelPurpose[]) => { setOpen(false); onUse(chosen); };
  if (waitsFor && jobs.length) return <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={t('models.useLabel', { name })}>{t('local.useAction')}</WaitButton>;
  return jobs.length > 0 && (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button data-slot="button" size="sm" variant="outline" className="h-8" disabled={disabled} aria-label={t('models.useLabel', { name })}>{t('local.useAction')}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {jobs.map((job) => <DropdownMenuItem key={job} onSelect={() => use([job])}>{t(`models.useFor.${job}`)}</DropdownMenuItem>)}
        {jobs.length === 2 && <DropdownMenuItem onSelect={() => use(jobs)}>{t('models.useFor.both')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SpeedCheck({ provider, model, timed, busy }: { provider: string; model: string; timed: boolean; busy: boolean }) {
  const { t, errorMessage } = useI18n();
  const check = useSpeedCheck();
  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="outline" disabled={busy || check.isPending} onClick={() => check.mutate({ provider, model })}>
        <Gauge aria-hidden="true" />{t(check.isPending ? 'models.speedRunning' : timed ? 'models.speedAgain' : 'models.speedCheck')}
      </Button>
      {check.error ? <p role="alert" className="text-destructive text-xs">{errorMessage(check.error)}</p>
        : <p role="status" className="text-muted-foreground text-xs">{t('models.speedHint')}</p>}
    </div>
  );
}

export function UsedBadge({ children }: { children: string }) {
  return <Badge variant="success"><Check aria-hidden="true" className="size-3" />{children}</Badge>;
}
