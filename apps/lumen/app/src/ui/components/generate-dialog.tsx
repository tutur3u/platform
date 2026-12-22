import { useQuery } from '@tanstack/react-query';
import type { UsageCharge as Charge } from '../../usage/types';
import { scenarioPromptQuery } from '../guide-api';
import { settingsQuery } from '../settings-api';
import { Markdown } from './markdown';
import { PromptSuggestions, useGenerateSuggestions } from './prompt-suggestions';
import { UsageCharge } from './usage-charge';
import { Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from './single-line-select';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, api, apiStream } from '../api';
import { useI18n } from '../i18n';
import { rememberedModel, rememberModel } from '../lib/model-memory';
import { plainValue } from '../lib/records';
import { readPreference, writePreference } from '../preferences';
import type { Collection, ProviderInfo, RecordData, StoredRecord } from '../types';
import { ModelPicker } from './model-picker';

export type GenerateMode =
  | { kind: 'create'; examples?: StoredRecord[]; instruction?: string }
  | { kind: 'rewrite'; record: StoredRecord };

export interface GenerateResult {
  /** Records to review before they are added, or the rewrite to apply. */
  items: RecordData[];
  skipped: number;
  usage?: Charge;
}

type Phase =
  | { name: 'form' }
  | { name: 'running'; started: number; streamed: RecordData[] }
  | { name: 'review'; items: RecordData[]; picked: boolean[]; usage?: Charge };

function initialProvider(providers: ProviderInfo[], preferred?: string | null) {
  const configured = providers.find((p) => p.id === preferred && (p.ready || p.local));
  const remembered = providers.find((p) => p.id === readPreference('lumen.provider') && p.ready);
  // A connected model is preferred over the offline sample data.
  return (configured ?? remembered ?? providers.find((p) => p.ready && p.id !== 'sample') ?? providers[0])?.id ?? '';
}

export function GenerateDialog({
  open,
  onOpenChange,
  collection,
  providers,
  mode,
  onAccept,
  onRun,
  recent = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collection: Collection;
  providers: ProviderInfo[];
  mode: GenerateMode;
  recent?: StoredRecord[];
  /** Adds (or, for a rewrite, applies) the records the user kept. */
  onAccept: (items: RecordData[], model: string) => Promise<boolean>;
  /** Reports a run's start and end, for the toast that follows it outside the dialog. */
  onRun: (run: Promise<GenerateResult>) => void;
}) {
  const { t, language, errorMessage, fieldLabel, collectionName } = useI18n();
  const ids = { provider: useId(), model: useId(), instruction: useId(), count: useId(), review: useId() };
  const rewrite = mode.kind === 'rewrite';
  const settings = useQuery(settingsQuery);
  const defaults = settings.data?.values;
  const [providerId, setProviderId] = useState(() => initialProvider(providers, defaults?.['default.generate.provider']));
  const provider = providers.find((item) => item.id === providerId);
  const [model, setModel] = useState(() => (
    (defaults?.['default.generate.provider'] === providerId && defaults?.['default.generate.model']) || rememberedModel(providerId) || provider?.defaultModel || ''
  ));
  const [instruction, setInstruction] = useState<string | undefined>(mode.kind === 'create' ? mode.instruction : '');
  const [count, setCount] = useState('5');
  const suggestions = useGenerateSuggestions(collection, recent, Number(count) || 5);
  const scenario = useQuery(scenarioPromptQuery(collection.id)).data;
  if (scenario) suggestions.unshift({ label: t('guide.scenarioPrompt'), text: scenario.generate[language] });
  const prompt = instruction ?? suggestions[0]!.text;
  const [review, setReview] = useState(() => readPreference('lumen.review') !== 'off');
  const [phase, setPhase] = useState<Phase>({ name: 'form' });
  const [error, setError] = useState<unknown>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const chooseProvider = (id: string) => {
    setProviderId(id);
    const next = providers.find((item) => item.id === id);
    setModel(rememberedModel(id) || next?.defaultModel || '');
  };

  const examples = mode.kind === 'rewrite' ? [mode.record] : (mode.examples ?? []);
  const needsModel = Boolean(provider && provider.id !== 'sample');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!provider) return;
    setError(null);
    const requested = count.trim() ? Number(count) : 5;
    if (!rewrite && (!Number.isInteger(requested) || requested < 1 || requested > 50)) {
      setError(new ApiError('invalid_count'));
      return;
    }
    writePreference('lumen.provider', providerId);
    rememberModel(providerId, model);
    const controller = new AbortController();
    abort.current = controller;
    const preview = rewrite || review;
    const body = {
      provider: providerId,
      model: needsModel ? model : undefined,
      instruction: rewrite
        ? `Rewrite and expand the existing record below: keep its meaning and facts, make it clearer and more complete. ${instruction ?? ''}`.trim()
        : prompt.trim() || suggestions[0]!.text,
      count: rewrite ? 1 : requested,
      locale: language,
      preview,
      includeUsage: true,
      examples: examples.length ? examples.map((record) => record.data) : undefined,
    };
    setPhase({ name: 'running', started: Date.now(), streamed: [] });
    // A preview of new records streams in as the model writes them; the rest wait for the whole reply.
    const run: Promise<GenerateResult & { saved: boolean }> =
      preview && !rewrite
        ? streamRun(controller.signal, body)
        : api<{ records: StoredRecord[]; items?: RecordData[]; skipped: number; usage?: Charge }>(`/api/collections/${collection.id}/generate`, {
            method: 'POST',
            signal: controller.signal,
            body,
          }).then((result) => ({
            items: result.items ?? result.records.map((record) => record.data),
            skipped: result.skipped,
            saved: !preview,
            usage: result.usage,
          }));
    onRun(run);
    try {
      const result = await run;
      if (preview) setPhase({ name: 'review', items: result.items, picked: result.items.map(() => true), usage: result.usage });
      else onOpenChange(false);
    } catch (caught) {
      setPhase({ name: 'form' });
      if (!controller.signal.aborted) setError(caught);
    }
  };

  const streamRun = async (signal: AbortSignal, body: object) => {
    const items: RecordData[] = [];
    let skipped = 0;
    let finished = false;
    let usage: Charge | undefined;
    type Event =
      | { type: 'started'; total: number }
      | { type: 'record'; index: number; data: RecordData }
      | { type: 'skipped'; index: number }
      | { type: 'done'; received: number; skipped: number; usage?: Charge };
    await apiStream<Event>(`/api/collections/${collection.id}/generate/stream`, {
      body,
      signal,
      onEvent: (event) => {
        if (event.type === 'record') {
          items.push(event.data);
          setPhase((current) => (current.name === 'running' ? { ...current, streamed: [...items] } : current));
        } else if (event.type === 'skipped') skipped += 1;
        else if (event.type === 'done') {
          finished = true;
          skipped = event.skipped;
          usage = event.usage;
        }
      },
    });
    if (!finished) throw new ApiError('offline');
    if (!items.length) throw new ApiError('generation_empty');
    return { items, skipped, saved: false, usage };
  };

  const accept = async () => {
    if (phase.name !== 'review') return;
    const kept = phase.items.filter((_, index) => phase.picked[index]);
    if (await onAccept(kept, model || providerId)) onOpenChange(false);
  };

  const title = collection.fields[0];
  const grouped = {
    cloud: providers.filter((item) => !item.local && item.id !== 'sample'),
    local: providers.filter((item) => item.local),
    offline: providers.filter((item) => item.id === 'sample'),
  };
  const name = (item: ProviderInfo) => (item.id === 'sample' ? t('generate.sample') : item.label);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) abort.current?.abort();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-muted-foreground" aria-hidden="true" />
            {rewrite ? t('rewrite.title') : t('generate.title')}
          </DialogTitle>
          <DialogDescription>{collectionName(collection)}</DialogDescription>
        </DialogHeader>

        {phase.name === 'review' ? (
          <>
          <UsageCharge value={phase.usage} />
          {reviewList({
            collection,
            items: phase.items,
            picked: phase.picked,
            onToggle: (index) =>
              setPhase({ ...phase, picked: phase.picked.map((value, i) => (i === index ? !value : value)) }),
            onToggleAll: (value) => setPhase({ ...phase, picked: phase.items.map(() => value) }),
          })}
          </>
        ) : phase.name === 'running' ? (
          <div className="min-w-0 space-y-3" role="status" aria-live="polite">
            <p className="text-muted-foreground text-sm">
              {phase.streamed.length ? t('generate.streaming', { n: phase.streamed.length, total: Number(count) || 0 }) : t('generate.running')}
            </p>
            {phase.streamed.length > 0 && (
              <ul className="max-h-[40vh] space-y-2 overflow-y-auto" aria-label={t('generate.streamedList')}>
                {phase.streamed.map((data, index) => (
                  <li key={index} className="animate-in fade-in rounded-lg border p-3">
                    <p className="truncate font-medium">{title ? plainValue(title, data[title.key]) : ''}</p>
                    {collection.fields.slice(1).map((field) => {
                      const value = plainValue(field, data[field.key], [t('app.yes'), t('app.no')]);
                      return !value ? null : field.type === 'longtext'
                        ? <Markdown key={field.key} text={value} streaming />
                        : <p key={field.key} className="truncate text-muted-foreground text-sm" title={value}>{value}</p>;
                    })}
                  </li>
                ))}
              </ul>
            )}
            {Array.from({ length: Math.max(0, Math.min((rewrite ? 1 : Number(count) || 3) - phase.streamed.length, phase.streamed.length ? 1 : 4)) }, (_, index) => (
              <div key={index} className="space-y-2 rounded-lg border p-3">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-5/6" />
              </div>
            ))}
          </div>
        ) : (
          <form id={ids.review} className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
            {examples.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 p-2 text-sm">
                <span className="text-muted-foreground">{t(rewrite ? 'rewrite.from' : 'generate.basedOn')}</span>
                {examples.map((record) => (
                  <Badge key={record.id} variant="secondary">
                    {title ? plainValue(title, record.data[title.key]) : record.id}
                  </Badge>
                ))}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={ids.provider}>{t('generate.provider')}</Label>
                <Select value={providerId} onValueChange={chooseProvider}>
                  <SelectTrigger id={ids.provider} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['cloud', 'local', 'offline'] as const).map((group) =>
                      grouped[group].length ? (
                        <SelectGroup key={group}>
                          <SelectLabel>{t(`generate.group.${group}`)}</SelectLabel>
                          {grouped[group].map((item) => (
                            <SelectItem key={item.id} value={item.id} disabled={!item.ready && !item.local}>
                              {item.ready || item.local ? name(item) : `${name(item)} - ${t('generate.notReady')}`}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ) : null
                    )}
                  </SelectContent>
                </Select>
              </div>
              {needsModel && provider && (
                <div className="space-y-2">
                  <Label htmlFor={ids.model}>{t('generate.model')}</Label>
                  <ModelPicker id={ids.model} provider={provider} value={model} onChange={setModel} />
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.instruction}>{rewrite ? t('rewrite.instruction') : t('generate.instruction')}</Label>
              <Textarea
                id={ids.instruction}
                rows={4}
                maxLength={3800}
                value={prompt}
                placeholder={rewrite ? t('rewrite.placeholder') : t('generate.instructionPlaceholder')}
                onChange={(event) => setInstruction(event.target.value)}
              />
              {!rewrite && <PromptSuggestions items={suggestions} onChoose={setInstruction} />}
            </div>
            {!rewrite && (
              <div className="flex flex-wrap items-end gap-6">
                <div className="w-32 space-y-2">
                  <Label htmlFor={ids.count}>{t('generate.count')}</Label>
                  <Input
                    id={ids.count}
                    type="number"
                    min={1}
                    max={50}
                    value={count}
                    placeholder={t('generate.countPlaceholder')}
                    onChange={(event) => setCount(event.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2 pb-2">
                  <Switch
                    id={`${ids.review}-switch`}
                    checked={review}
                    onCheckedChange={(value) => {
                      setReview(value);
                      writePreference('lumen.review', value ? 'on' : 'off');
                    }}
                  />
                  <Label htmlFor={`${ids.review}-switch`}>{t('generate.review')}</Label>
                </div>
              </div>
            )}
            {error !== null && (
              <p className="text-destructive text-sm" role="alert">
                {errorMessage(error)}
              </p>
            )}
          </form>
        )}

        <DialogFooter>
          {phase.name === 'review' ? (
            <>
              <Button variant="ghost" onClick={() => setPhase({ name: 'form' })}>
                {t('generate.again')}
              </Button>
              <Button onClick={() => void accept()} disabled={!phase.picked.some(Boolean)}>
                {rewrite ? t('rewrite.apply') : t('generate.add', { n: phase.picked.filter(Boolean).length })}
              </Button>
            </>
          ) : phase.name === 'running' ? (
            <Button
              variant="outline"
              onClick={() => {
                abort.current?.abort();
                setPhase({ name: 'form' });
              }}
            >
              {t('app.cancel')}
            </Button>
          ) : (
            <Button type="submit" form={ids.review} disabled={!provider || (!provider.ready && !provider.local) || (needsModel && !model)}>
              <Sparkles aria-hidden="true" />
              {t('generate.button')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  // Called as a function, not rendered as a component, so the list keeps its state between renders.
  function reviewList({
    collection: target,
    items,
    picked,
    onToggle,
    onToggleAll,
  }: {
    collection: Collection;
    items: RecordData[];
    picked: boolean[];
    onToggle: (index: number) => void;
    onToggleAll: (value: boolean) => void;
  }) {
    const [first, ...rest] = target.fields;
    return (
      <div className="min-w-0 space-y-2">
        {!rewrite && (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <Checkbox
              id={`${ids.review}-all`}
              checked={picked.every(Boolean) ? true : picked.some(Boolean) ? 'indeterminate' : false}
              onCheckedChange={(value) => onToggleAll(value === true)}
            />
            <Label htmlFor={`${ids.review}-all`}>{t('generate.reviewCount', { n: items.length })}</Label>
          </div>
        )}
        <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
          {items.map((data, index) => (
            <li key={index} className="flex gap-3 rounded-lg border p-3">
              {!rewrite && (
                <Checkbox
                  aria-label={t('records.selectOne')}
                  checked={picked[index]}
                  onCheckedChange={() => onToggle(index)}
                  className="mt-0.5"
                />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">{first ? plainValue(first, data[first.key]) : ''}</p>
                <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
                  {rest
                    .filter((field) => data[field.key] !== null && data[field.key] !== '')
                    .map((field) => (
                      <div key={field.key} className="contents">
                        <dt className="text-muted-foreground">{fieldLabel(target, field)}</dt>
                        <dd className={field.type === 'longtext' ? 'whitespace-pre-wrap' : 'truncate'}>
                          {field.type === 'longtext'
                            ? <Markdown text={plainValue(field, data[field.key])} />
                            : plainValue(field, data[field.key], [t('app.yes'), t('app.no')])}
                        </dd>
                      </div>
                    ))}
                </dl>
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  }
}
