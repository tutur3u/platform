import { useQuery } from '@tanstack/react-query';
import { same } from '../../models/alternative';
import type { ModelList } from '../../models/types';
import type { FinderModel } from '../../review/types';
import type { UsageCharge as Charge } from '../../usage/types';
import { scenarioPromptQuery } from '../guide-api';
import { settingsQuery } from '../settings-api';
import { FieldValue, useValueText } from './field-value';
import { Markdown } from './markdown';
import { PromptSuggestions, useGenerateSuggestions } from './prompt-suggestions';
import { UsageCharge } from './usage-charge';
import { FlaskConical, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, api, apiStream } from '../api';
import { useI18n } from '../i18n';
import { NO_MODEL } from '../../local-ai/catalog';
import { rememberedModel } from '../lib/model-memory';
import { plainValue } from '../lib/records';
import { readPreference, writePreference } from '../preferences';
import type { Collection, ProviderInfo, RecordData, StoredRecord } from '../types';
import { usePrice } from '../model-catalog-api';
import { modelChoicesQuery, useCatalogModels } from '../model-choice-api';
import { KeyChoice } from './key-choice';
import { ModelFailure } from './model-failure';
import { ModelHere } from './model-here';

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

/** What is wrong with the form itself, whichever model is asked. */
const ABOUT_FORM = new Set(['invalid_count', 'invalid_instruction', 'invalid_request']);

/** The model a run starts with: the one saved for this, the one used before, the one for questions, else the usual model of a ready source. */
function firstModel({ models, usual }: ModelList): FinderModel | undefined {
  const before = readPreference('lumen.provider') ?? '';
  const source = models.filter((item) => item.provider === before);
  return usual.generate ?? source.find((item) => item.model === rememberedModel(before)) ?? source.find((item) => item.first)
    ?? models.find((item) => same(item, usual.ask)) ?? models.find((item) => item.first) ?? models[0];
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
  const valueText = useValueText();
  const ids = { model: useId(), instruction: useId(), count: useId(), review: useId() };
  const rewrite = mode.kind === 'rewrite';
  const settings = useQuery(settingsQuery);
  const choices = useQuery(modelChoicesQuery).data;
  const price = usePrice();
  /** Picked here, for this time. */
  const [picked, setPicked] = useState<FinderModel | 'sample'>();
  const canSample = providers.some((item) => item.id === 'sample');
  const saved = settings.data?.values['default.generate.provider'];
  // A connected model is preferred over the offline sample data. None means the person picks one each time.
  const chosen = picked ?? (saved === 'sample' ? 'sample' : !settings.data || saved === NO_MODEL ? undefined : choices && (firstModel(choices) ?? (canSample ? 'sample' : undefined)));
  const model = chosen === 'sample' ? undefined : chosen;
  const catalog = useCatalogModels(model?.place === 'cloud');
  const details = model?.place === 'cloud' && catalog?.find((item) => item.provider === model.provider && item.model === model.model);
  const [instruction, setInstruction] = useState<string | undefined>(mode.kind === 'create' ? mode.instruction : '');
  const [count, setCount] = useState('5');
  const suggestions = useGenerateSuggestions(collection, recent, Number(count) || 5);
  const scenario = useQuery(scenarioPromptQuery(collection.id)).data;
  if (scenario) suggestions.unshift({ label: t('guide.scenarioPrompt'), text: scenario.generate[language] });
  const prompt = instruction ?? suggestions[0]!.text;
  const [review, setReview] = useState(() => readPreference('lumen.review') !== 'off');
  const [phase, setPhase] = useState<Phase>({ name: 'form' });
  const [error, setError] = useState<unknown>(null);
  /** What the last run used. */
  const [used, setUsed] = useState<FinderModel | 'sample'>('sample');
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const examples = mode.kind === 'rewrite' ? [mode.record] : (mode.examples ?? []);

  const start = async (run: FinderModel | 'sample' | undefined) => {
    if (!run) return;
    setUsed(run);
    setError(null);
    const requested = count.trim() ? Number(count) : 5;
    if (!rewrite && (!Number.isInteger(requested) || requested < 1 || requested > 50)) {
      setError(new ApiError('invalid_count'));
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    const preview = rewrite || review;
    const body = {
      ...(run === 'sample' ? { provider: run } : { provider: run.provider, model: run.model, place: run.place }),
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
    const running: Promise<GenerateResult & { saved: boolean }> =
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
    onRun(running);
    try {
      const result = await running;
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
    if (await onAccept(kept, used === 'sample' ? used : used.model)) onOpenChange(false);
  };

  const title = collection.fields[0];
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
                      const value = valueText(collection, field, data[field.key]);
                      return !value ? null : field.type === 'longtext'
                        ? <Markdown key={field.key} text={value} streaming record />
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
          <form id={ids.review} className="min-w-0 space-y-4" noValidate onSubmit={(event) => { event.preventDefault(); void start(chosen); }}>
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
            <div className="min-w-0 space-y-2">
              <Label htmlFor={ids.model}>{t('generate.model')}</Label>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {(choices && settings.data) || picked ? <ModelHere job="generate" records={examples.length > 0} id={ids.model} value={model} onChange={setPicked} /> : <Skeleton aria-hidden="true" className="h-8 w-56" />}
                {canSample && <Button type="button" size="sm" variant={chosen === 'sample' ? 'secondary' : 'ghost'} className="h-auto min-h-8 max-w-full whitespace-normal text-left" aria-pressed={chosen === 'sample'} onClick={() => setPicked('sample')}><FlaskConical aria-hidden="true" />{t('generate.sample')}</Button>}
              </div>
              {details && <p className="text-muted-foreground text-xs">{price(details)}</p>}
              {model?.place === 'cloud' && <KeyChoice provider={model.provider} id={`${ids.model}-key`} />}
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
            {error !== null && (used === 'sample' || (error instanceof ApiError && ABOUT_FORM.has(error.code))
              ? <p className="text-destructive text-sm" role="alert">{errorMessage(error)}</p>
              : <ModelFailure job="generate" records={examples.length > 0} model={used} error={error} picked={model} onRun={(next) => { setPicked(next); void start(next); }} />)}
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
            <Button type="submit" form={ids.review} disabled={!chosen}>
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
                          <FieldValue collection={target} field={field} value={data[field.key]} />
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
