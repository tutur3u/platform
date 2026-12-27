import { Link } from '@tanstack/react-router';
import { ShieldCheck } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId } from 'react';
import { useI18n } from '../../i18n';
import { POPULATE_LIMITS, type ContentLanguage, type PopulateSettings } from '../../lib/populate/plan';
import type { Collection, ProviderInfo } from '../../types';
import { CollectionIcon } from '../collection-icon';
import { ModelPicker } from '../model-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../single-line-select';
import { Chip, IndustryPicker, Segmented } from './populate-controls';
import { usePopulateText } from './use-populate-text';

export interface PopulateTarget {
  scope: 'dataset' | 'all';
  /** The dataset the dialog was opened from, if any. */
  home?: string;
  picked: string[];
}

/** Numbers stay as typed while editing; the plan clamps them when the run starts. */
const typedNumber = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));
const shown = (value: number) => (Number.isNaN(value) ? '' : value);

export function PopulateForm({
  formId,
  settings,
  onSettings,
  target,
  onTarget,
  collections,
  providers,
  providerId,
  onProvider,
  model,
  modelHistory,
  onModel,
  planned,
  onSubmit,
}: {
  formId: string;
  settings: PopulateSettings;
  onSettings: (next: PopulateSettings) => void;
  target: PopulateTarget;
  onTarget: (next: PopulateTarget) => void;
  collections: Collection[];
  providers: ProviderInfo[];
  providerId: string;
  onProvider: (id: string) => void;
  model: string;
  modelHistory: string[];
  onModel: (model: string) => void;
  planned: { records: number; batches: number };
  onSubmit: () => void;
}) {
  const { p } = usePopulateText();
  const { t, collectionName } = useI18n();
  const ids = { provider: useId(), model: useId(), size: useId(), batches: useId(), cost: useId(), language: useId(), focus: useId(), review: useId() };
  const set = <K extends keyof PopulateSettings>(key: K, value: PopulateSettings[K]) => onSettings({ ...settings, [key]: value });
  const provider = providers.find((item) => item.id === providerId);
  const togglePicked = (id: string) => onTarget({
    ...target,
    picked: target.picked.includes(id) ? target.picked.filter((item) => item !== id) : [...target.picked, id],
  });

  return (
    <form
      id={formId}
      className="min-w-0 space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {target.home && (
        <Segmented
          label={p('populate.scope')}
          value={target.scope}
          options={[
            { value: 'dataset' as const, label: p('populate.scope.dataset') },
            { value: 'all' as const, label: p('populate.scope.all') },
          ]}
          onChange={(scope) => onTarget({ ...target, scope })}
        />
      )}
      {target.scope === 'all' && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium text-sm">{p('populate.scope.pick')}</legend>
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto p-0.5">
            {collections.map((collection) => (
              <Chip key={collection.id} pressed={target.picked.includes(collection.id)} title={collectionName(collection)} onToggle={() => togglePicked(collection.id)}>
                <span className="inline-flex items-center gap-1">
                  <CollectionIcon collection={collection} className="size-3.5 shrink-0" />
                  {collectionName(collection)}
                </span>
              </Chip>
            ))}
          </div>
          {!target.picked.length && <p className="text-destructive text-sm" role="alert">{p('populate.scope.none')}</p>}
        </fieldset>
      )}

      <IndustryPicker industries={settings.industries} custom={settings.custom} onChange={(next) => onSettings({ ...settings, ...next })} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Segmented
          label={p('populate.mode')}
          value={settings.mode}
          options={(['single', 'mix', 'rotate'] as const).map((value) => ({ value, label: p(`populate.mode.${value}`) }))}
          onChange={(value) => set('mode', value)}
        />
        <Segmented
          label={p('populate.diversity')}
          value={settings.diversity}
          options={(['focused', 'balanced', 'wide'] as const).map((value) => ({ value, label: p(`populate.diversity.${value}`) }))}
          onChange={(value) => set('diversity', value)}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <Label htmlFor={ids.size}>{p('populate.batchSize')}</Label>
          <Input id={ids.size} type="number" inputMode="numeric" min={POPULATE_LIMITS.batchSize.min} max={POPULATE_LIMITS.batchSize.max}
            value={shown(settings.batchSize)} placeholder={p('populate.batchSizePlaceholder')}
            onChange={(event) => set('batchSize', typedNumber(event.target.value))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.batches}>{p('populate.batches')}</Label>
          <Input id={ids.batches} type="number" inputMode="numeric" min={POPULATE_LIMITS.batches.min} max={POPULATE_LIMITS.batches.max}
            value={shown(settings.batches)} placeholder={p('populate.batchesPlaceholder')}
            onChange={(event) => set('batches', typedNumber(event.target.value))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.cost}>{p('populate.costCap')}</Label>
          <Input id={ids.cost} type="number" inputMode="decimal" min={0} max={POPULATE_LIMITS.maxCostUsd} step={0.05}
            value={settings.maxCostUsd || ''} placeholder={p('populate.costCapPlaceholder')}
            onChange={(event) => set('maxCostUsd', Math.max(0, typedNumber(event.target.value) || 0))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.language}>{p('populate.language')}</Label>
          <Select value={settings.language} onValueChange={(value) => set('language', value as ContentLanguage)}>
            <SelectTrigger id={ids.language} className="w-full">
              <SelectValue placeholder={p('populate.languagePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {(['app', 'en', 'vi', 'mixed'] as const).map((value) => (
                <SelectItem key={value} value={value}>{p(`populate.language.${value}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-muted-foreground text-sm tabular-nums" aria-live="polite">
        {p('populate.plan', { n: planned.records, b: planned.batches })}
      </p>

      {providers.length ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={ids.provider}>{p('populate.provider')}</Label>
            <Select value={providerId} onValueChange={onProvider}>
              <SelectTrigger id={ids.provider} className="w-full">
                <SelectValue placeholder={p('populate.providerPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {providers.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {provider && (
            <div className="min-w-0 space-y-2 [&_.key-choice]:flex-wrap">
              <Label htmlFor={ids.model}>{t('generate.model')}</Label>
              <ModelPicker id={ids.model} provider={provider} value={model} history={modelHistory} onChange={onModel} />
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
          <span className="text-muted-foreground">{p('populate.noProvider')}</span>
          <Button asChild size="sm" variant="outline"><Link to="/settings">{p('populate.openSettings')}</Link></Button>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor={ids.focus}>{p('populate.focus')}</Label>
        <Textarea
          id={ids.focus}
          className="min-w-0 max-w-full"
          rows={2}
          maxLength={POPULATE_LIMITS.focus}
          value={settings.focus}
          placeholder={p('populate.focusPlaceholder')}
          onChange={(event) => set('focus', event.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Switch id={ids.review} checked={settings.saveMode === 'review'} onCheckedChange={(value) => set('saveMode', value ? 'review' : 'auto')} />
          <Label htmlFor={ids.review}>{p('populate.review')}</Label>
        </div>
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
          {p('populate.privacy')}
        </p>
      </div>
    </form>
  );
}
