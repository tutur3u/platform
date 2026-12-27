import { useQuery } from '@tanstack/react-query';
import { MemoryStick, RotateCcw, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { useI18n } from '../i18n';
import { type LocalProvider, modelTitle, sameModel } from '../lib/local-model-list';
import { localProvidersQuery, machineQuery, useLocalSetup } from '../local-ai-api';
import { type Guard, guardQuery, type GuardLevel, type LoadedModel, loadedQuery, useSaveGuard, useUnload } from '../memory-api';
import { ChoiceRows } from './choice-rows';
import { Fact, IconButton } from './icon-fact';
import { isRuntime } from './load-anyway';
import { memorySize } from './model-row';
import { SettingsRow, SettingsSection } from './settings-section';

const GIB = 1024 ** 3;
const SMALLEST = 0.5;
const LEVELS: readonly GuardLevel[] = ['off', 'relaxed', 'balanced', 'strict', 'custom'];
const inGigabytes = (bytes: number) => Math.max(SMALLEST, Math.round((bytes / GIB) * 2) / 2);

/** The readable name and the server of a model in memory. */
export function useLoadedName() {
  const providers = useQuery(localProvidersQuery).data as readonly LocalProvider[] | undefined;
  return ({ provider: id, model }: Pick<LoadedModel, 'provider' | 'model'>) => {
    const provider = providers?.find((item) => item.id === id);
    return { name: modelTitle(model, provider?.models.find((item) => sameModel(model, item.id)), provider?.id), server: provider?.label ?? '' };
  };
}

/** What this model holds in memory now, when it is loaded. */
export function useLoaded(provider: string | undefined, model: string | undefined) {
  return useQuery(loadedQuery).data?.find((item) => item.provider === provider && model !== undefined && (sameModel(model, item.model) || sameModel(item.model, model)));
}

export function useLoadedWords() {
  const { t, language } = useI18n();
  const clock = new Intl.DateTimeFormat(language, { timeStyle: 'short' });
  const number = new Intl.NumberFormat(language);
  return ({ bytes, aboutBytes, unloadsAt, context, lumenContext }: LoadedModel) => {
    const size = bytes !== null ? memorySize(bytes, language) : aboutBytes !== null ? t('hardware.about', { size: memorySize(aboutBytes, language) }) : undefined;
    // Ollama gives a date far away for a model it keeps.
    const ends = unloadsAt ? Date.parse(unloadsAt) : Number.NaN;
    const other = context && lumenContext ? t('models.otherContext', { now: number.format(context), wanted: number.format(lumenContext) }) : undefined;
    return { size, other, until: ends > Date.now() && ends < Date.now() + 86_400_000 ? t('hardware.unloadsAt', { time: clock.format(ends) }) : undefined };
  };
}

/** A mark for a model in memory: how much it takes, and until when. */
export function LoadedFact({ item }: { item: LoadedModel }) {
  const { t, language } = useI18n();
  const { size, until, other } = useLoadedWords()(item);
  return <>
    <Fact icon={MemoryStick} tone="good" text={size ? t('hardware.loadedSize', { size }) : t('hardware.loadedWord')} tip={[t('models.inMemoryTip'), until].filter(Boolean).join(' ')} />
    {other && item.context && <Fact icon={TriangleAlert} tone="warning" text={t('hardware.longContext', { n: new Intl.NumberFormat(language, { notation: 'compact' }).format(item.context) })} tip={other} />}
  </>;
}

/** Takes one model out of memory. It stays installed and chosen. With more context than Lumen needs, it can also be loaded again. */
export function UnloadButton({ item, name }: { item: LoadedModel; name: string }) {
  const { t, errorMessage } = useI18n();
  const unload = useUnload();
  return <>
    {item.lumenContext && isRuntime(item.provider) && <LoadAgain provider={item.provider} model={item.model} context={item.lumenContext} name={name} />}
    <Button type="button" size="sm" variant="outline" className="h-8" disabled={unload.isPending} aria-busy={unload.isPending} aria-label={t('hardware.unloadLabel', { name })}
      onClick={() => unload.mutate({ provider: item.provider, model: item.model }, { onError: (error) => toast.error(errorMessage(error)) })}>{t(unload.isPending ? 'hardware.unloading' : 'hardware.unload')}</Button>
  </>;
}

/** Loads a model in memory once more, with the context length Lumen uses. Nothing is saved. */
export function LoadAgain({ provider, model, context, name }: { provider: RuntimeId; model: string; context: number; name: string }) {
  const { t, language, errorMessage } = useI18n();
  const { status, start } = useLocalSetup(provider);
  const kind = useQuery(localProvidersQuery).data?.find((item) => item.id === provider)?.models.find((item) => sameModel(model, item.id))?.kind;
  return <IconButton icon={RotateCcw} disabled={start.isPending || status.data?.job.state === 'working'}
    label={t('hardware.loadAgain', { name, n: new Intl.NumberFormat(language).format(context) })}
    onClick={() => start.mutate({ action: 'load', again: true, model, purposes: [kind === 'embedding' ? 'embeddings' : 'ask'] }, { onError: (error) => toast.error(errorMessage(error)) })} />;
}

/** The models in memory now, what each takes, and a way to give that memory back. */
export function LoadedModels() {
  const { t, errorMessage } = useI18n();
  const { data: loaded, error } = useQuery(loadedQuery);
  const named = useLoadedName();
  const words = useLoadedWords();
  return (
    <SettingsSection id="loaded" title={t('hardware.loaded')} description={t('hardware.loadedHint')}>
      {loaded?.map((item) => {
        const { name, server } = named(item);
        const { size, until, other } = words(item);
        return (
          <SettingsRow key={`${item.provider}/${item.model}`} label={name} hint={<>{[t('models.inEngine', { name: server }), until].filter(Boolean).join(' · ')}{other && <span className="block">{other}</span>}</>}>
            <span className="text-sm tabular-nums">{size ?? t('hardware.sizeUnknown')}</span>
            <UnloadButton item={item} name={name} />
          </SettingsRow>
        );
      })}
      {loaded?.length === 0 && <p className="p-4 md:px-5 text-muted-foreground text-sm">{t('hardware.noneLoaded')}</p>}
      {error && <p role="alert" className="p-4 md:px-5 text-destructive text-sm">{errorMessage(error)}</p>}
    </SettingsSection>
  );
}

/** How careful Lumen is before it loads a local model. */
export function MemoryLimit() {
  const { t, language, errorMessage } = useI18n();
  const { data: guard, error } = useQuery(guardQuery);
  const machine = useQuery(machineQuery).data;
  const save = useSaveGuard();
  const problem = save.error ?? error;
  if (!guard) return problem ? <p role="alert" className="text-destructive text-sm">{errorMessage(problem)}</p> : null;
  const choose = (level: GuardLevel) => {
    if (level === guard.level) return;
    // A first amount for Custom: the limit in use now, or half of what a model can use here.
    const start = guard.customBytes ?? inGigabytes(guard.limitBytes ?? (machine?.usableBytes ?? 8 * GIB) / 2) * GIB;
    save.mutate(level === 'custom' ? { level, customBytes: start } : { level });
  };
  return (
    <SettingsSection id="memory-limit" title={t('hardware.limit')} description={t('hardware.limitHint')}>
      <ChoiceRows label={t('hardware.limit')} value={guard.level} disabled={save.isPending} onChange={choose}
        choices={LEVELS.map((value) => ({ value, title: t(`hardware.level.${value}`), hint: t(`hardware.level.${value}Hint`) }))} />
      {guard.level === 'custom' && <CustomAmount key={guard.customBytes} guard={guard} busy={save.isPending} onSave={(customBytes) => save.mutate({ level: 'custom', customBytes })} />}
      {guard.level !== 'custom' && guard.limitBytes !== null && <p className="p-4 md:px-5 text-muted-foreground text-sm">{t('hardware.limitNow', { size: memorySize(guard.limitBytes, language) })}{guard.tightBytes !== null && ` ${t('hardware.tightFrom', { size: memorySize(guard.tightBytes, language) })}`}</p>}
      {problem && <p role="alert" className="p-4 md:px-5 text-destructive text-sm">{errorMessage(problem)}</p>}
    </SettingsSection>
  );
}

/** Saved on Enter or when the field is left, once it holds an amount that works. */
function CustomAmount({ guard, busy, onSave }: { guard: Guard; busy: boolean; onSave: (bytes: number) => void }) {
  const { t } = useI18n();
  const saved = guard.customBytes === null ? '' : String(Math.round((guard.customBytes / GIB) * 10) / 10);
  const [value, setValue] = useState(saved);
  const amount = Number(value);
  const valid = value.trim() !== '' && Number.isFinite(amount) && amount >= SMALLEST && amount <= 4_096;
  const commit = () => { if (valid && value !== saved) onSave(Math.round(amount * GIB)); };
  return (
    <SettingsRow label={<label htmlFor="memory-custom">{t('hardware.custom')}</label>} hint={<span id="memory-custom-hint" className={valid ? undefined : 'text-destructive'} role={valid ? undefined : 'alert'}>{t('hardware.customHint', { least: SMALLEST })}</span>}>
      <Input id="memory-custom" data-saves-itself="" type="number" inputMode="decimal" min={SMALLEST} max={4096} step={0.5} value={value} placeholder={t('hardware.customPlaceholder')} readOnly={busy}
        aria-invalid={!valid} aria-describedby="memory-custom-hint" className="h-9 w-28" onChange={(event) => setValue(event.target.value)} onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
      <span className="text-muted-foreground text-sm">GB</span>
    </SettingsRow>
  );
}
