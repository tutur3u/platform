import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, Cloud, Laptop, Plus, Router } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { same } from '../../models/alternative';
import type { ModelJob, ReadyModel } from '../../models/types';
import type { FinderModel, Place } from '../../review/types';
import { useI18n } from '../i18n';
import { modelTitle } from '../lib/local-model-list';
import { sourcePart } from '../lib/model-sources';
import { groupBy } from '../lib/older-browsers';
import { catalogQuery } from '../model-catalog-api';
import { modelChoicesQuery, useKeepModel, useModelName } from '../model-choice-api';
import { useSettingsNavigation } from '../settings-navigation';
import { useClosed } from '../web-state';
import { LoadingWord } from './loading';
import { useRuns } from './model-runs';
import { ProviderMark } from './provider-mark';

const PLACES = { device: Laptop, linked: Router, network: Router, cloud: Cloud };
const ORDER: Place[] = ['device', 'network', 'cloud'];
/** Models shown for one source before the rest is asked for. */
const SHOWN = 4;
const keyOf = ({ provider, model }: Pick<FinderModel, 'provider' | 'model'>) => `${provider} ${model}`;

/** Where a model runs, as an icon with its word. */
export function ModelPlace(model: Pick<FinderModel, 'provider' | 'place'>) {
  const { t } = useI18n();
  const place = useRuns(model)(model);
  const Icon = PLACES[place];
  return <span className="inline-flex shrink-0 items-center gap-1 font-normal text-muted-foreground text-xs"><Icon aria-hidden="true" className="size-3.5" /><span data-place-word="">{t(`here.place.${place}`)}</span></span>;
}

export interface ModelHereProps {
  /** What the model is for. It decides the words, and what "use for all" saves. */
  job: ModelJob;
  /** The model the next run uses. */
  value: FinderModel | null | undefined;
  /** The name of that model while it is not known yet where it runs. */
  waiting?: string;
  /** A model was picked, for the next run only unless the person said to keep it. Keeping it is done here. */
  onChange: (model: FinderModel) => void;
  /** Whether records are sent. Only Generate can go without. */
  records?: boolean;
  disabled?: boolean;
  id?: string;
}

/** Which model runs an action and where, and another one for this time or for good, without leaving the page. */
export function ModelHere({ job, value, waiting, onChange, records = job !== 'generate', disabled, id }: ModelHereProps) {
  const { t } = useI18n();
  const nameOf = useModelName(value);
  const runs = useRuns(value);
  const [open, setOpen] = useState(false);
  const label = value ? t('here.button', { name: nameOf(value), place: t(`here.place.${runs(value)}`) }) : waiting ? `${modelTitle(waiting)}. ${t('here.choose')}` : t('here.choose');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" id={id} size="sm" variant="outline" disabled={disabled} aria-label={label} title={value ? `${value.label} · ${value.model}` : undefined} className="h-8 min-w-0 max-w-full gap-1.5 px-2 font-normal">
          {value ? <>
            <ProviderMark provider={value.provider} size={16} />
            <span className="min-w-0 truncate">{nameOf(value)}</span>
            <ModelPlace provider={value.provider} place={value.place} />
          </> : <span className="min-w-0 truncate">{waiting ? modelTitle(waiting) : label}</span>}
          <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} aria-label={t('here.choose')} className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0">
        <Choices {...{ job, value, onChange, records }} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function Choices({ job, value, onChange, records, onClose }: Pick<ModelHereProps, 'job' | 'value' | 'onChange' | 'records'> & { onClose: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const nameOf = useModelName();
  const settings = useSettingsNavigation();
  const closed = useClosed();
  const { data } = useQuery(modelChoicesQuery);
  // Whoever looks for a model may want one in the cloud, so the list is asked for now.
  useQuery(catalogQuery);
  const keep = useKeepModel(job);
  const [keeping, setKeeping] = useState(false);
  const [typed, setTyped] = useState('');
  const [whole, setWhole] = useState<string>();
  const usual = data?.usual[job];
  const pick = (model: FinderModel, always = keeping) => {
    if (always) keep.mutate(model);
    onChange(model);
    onClose();
  };

  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item: ReadyModel) => { const text = `${nameOf(item)} ${item.model} ${item.label}`.toLowerCase(); return words.every((word) => text.includes(word)); };
  const now = [value?.provider, usual?.provider];
  const groups = [...groupBy(data?.models.filter(matches) ?? [], (item) => item.provider).values()].map((models) => {
    const { provider, label, place } = models[0]!;
    const listed = words.length || whole === provider ? models : models.filter((item, index) => index < SHOWN || item.first || same(item, value));
    return { provider, label, place, models: listed, hidden: models.length - listed.length, elsewhere: place !== 'device' && now.some(Boolean) && !now.includes(provider) };
  }).sort((a, b) => Number(a.elsewhere) - Number(b.elsewhere) || Number(b.provider === value?.provider) - Number(a.provider === value?.provider) || ORDER.indexOf(a.place) - ORDER.indexOf(b.place));
  const first = groups.find((group) => group.elsewhere);
  // A cloud can have a model nobody listed yet. The other jobs take listed ones only.
  const name = typed.trim();
  const others = (job === 'generate' || job === 'ask') && /^[\w./:@-]+$/.test(name) && !data?.models.some((item) => item.model === name)
    ? [...new Map(data?.models.filter((item) => item.place === 'cloud' && !closed(item.provider)).map((item) => [item.provider, item])).values()] : [];
  return <>
    <Command shouldFilter={false} label={t('here.search')} defaultValue={value ? keyOf(value) : undefined} className="min-h-0 flex-1">
      <CommandInput data-saves-itself="" placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
      <CommandList className="max-h-80 min-h-0">
        {!data && <div className="p-3"><LoadingWord srLabel={t('models.loading')} /></div>}
        {data && !groups.length && !others.length && <p role="status" className="p-3 text-muted-foreground text-sm">{t('here.noMatch')}</p>}
        {groups.map((group) => (
          <div key={group.provider}>
            {group === first && <p className="mx-1 border-t px-2 pt-2 text-muted-foreground text-xs">{t(records ? 'here.new.records' : 'here.new.request')}</p>}
            <CommandGroup heading={<span className="flex items-center gap-1.5"><ProviderMark provider={group.provider} size={14} /><span className="min-w-0 flex-1 truncate">{group.label}</span><ModelPlace provider={group.provider} place={group.place} /></span>}>
              {closed(group.provider) && <p className="px-2 pb-1 text-muted-foreground text-xs" data-web-kept>{t('webSwitch.kept')}</p>}
              {group.models.map((item) => (
                <CommandItem key={item.model} value={keyOf(item)} title={item.model} disabled={closed(item.provider)} onSelect={() => pick(item)}>
                  <Check aria-hidden="true" className={same(item, value) ? 'opacity-100' : 'opacity-0'} />
                  <span className="min-w-0 flex-1 truncate">{nameOf(item)}</span>
                  {same(item, usual) && <span className="shrink-0 text-muted-foreground text-xs">{t('here.usual')}</span>}
                </CommandItem>
              ))}
              {group.hidden > 0 && <CommandItem value={`more ${group.provider}`} onSelect={() => setWhole(group.provider)}><Plus aria-hidden="true" />{t('here.more', { n: group.hidden })}</CommandItem>}
            </CommandGroup>
          </div>
        ))}
        {others.length > 0 && <CommandGroup heading={t('models.other')}>{others.map(({ provider, label }) => (
          <CommandItem key={provider} value={`own ${provider}`} onSelect={() => pick({ provider, label, model: name, place: 'cloud' })}>
            <ProviderMark provider={provider} size={16} /><span className="min-w-0 flex-1 truncate">{t('here.use', { name })}</span><span className="shrink-0 text-muted-foreground text-xs">{label}</span>
          </CommandItem>))}</CommandGroup>}
        {!words.length && Boolean(data?.more.length) && (
          <CommandGroup heading={t('here.notReady')} className="border-t">
            {data!.more.map((source) => (
              <CommandItem key={source.provider} value={`set up ${source.provider}`} disabled={source.need === 'wait'} onSelect={() => { onClose(); settings.open('models', sourcePart(source.provider)); }}>
                <ProviderMark provider={source.provider} size={16} />
                <span className="min-w-0 flex-1 truncate">{source.label}</span>
                <span className="shrink-0 font-medium text-xs">{t(`here.need.${source.need}`)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
    <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
      {/* With a model picked already, this keeps that one. */}
      <Switch id={id} aria-describedby={`${id}-once`} checked={keeping} disabled={keep.isPending || closed(value?.provider)} onCheckedChange={(on) => { setKeeping(on); if (on && value && !same(value, usual)) pick(value, true); }} />
      <div className="min-w-0"><label htmlFor={id} className="block text-sm">{t(`here.keep.${job}`)}</label><p id={`${id}-once`} className="text-muted-foreground text-xs">{t('here.once')}</p></div>
    </div>
  </>;
}
