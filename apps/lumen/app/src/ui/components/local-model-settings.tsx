import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type ReactNode, useEffect, useId, useState } from 'react';
import type { MemoryEstimate } from '../../local-ai/lms-command';
import { INSTRUCTIONS_LENGTH, LOAD_SETTINGS, type ModelSetting, type ModelSettingsView, RANGES } from '../../local-ai/model-options';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { draftOf, type ModelDraft, readDraft } from '../lib/model-draft';
import { useLocalSetup } from '../local-ai-api';
import type { LocalProviderStatus } from '../types';
import { Loading } from './loading';
import { filesize, LocalJobProgress } from './local-job-progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

interface Props {
  provider: LocalProviderStatus & { id: RuntimeId };
  model: string;
  busy: boolean;
  onClose: () => void;
}

const DEFAULT = 'default';
const NUMBERS = ['temperature', 'topP', 'topK', 'repeatPenalty', 'maxTokens', 'seed'] as const;
const HINTS = { temperature: 'model.temperatureHint', maxTokens: 'model.maxTokensHint', seed: 'model.seedHint' } as const;

/** How one local model is loaded and how it answers. */
export function LocalModelSettings({ provider, model, busy, onClose }: Props) {
  const { t, errorMessage } = useI18n();
  const path = `/api/local-ai/model-settings/${provider.id}`;
  const view = useQuery({
    queryKey: ['model-settings', provider.id, model],
    queryFn: () => api<ModelSettingsView>(`${path}?model=${encodeURIComponent(model)}`),
    refetchOnMount: 'always', gcTime: 0,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-xl">
        <DialogTitle>{t('model.settingsTitle')}</DialogTitle>
        <DialogDescription className="shrink-0 truncate font-mono text-xs" title={model}>{model}</DialogDescription>
        {view.error ? <p role="alert" className="text-destructive text-sm">{errorMessage(view.error)}</p>
          : view.data ? <Editor key={view.dataUpdatedAt} view={view.data} provider={provider} path={path} busy={busy} onClose={onClose} />
            : <Loading className="py-8" />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ view, provider, path, busy, onClose }: { view: ModelSettingsView; provider: Props['provider']; path: string; busy: boolean; onClose: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const id = useId();
  const client = useQueryClient();
  const setup = useLocalSetup(provider.id);
  const [draft, setDraft] = useState<ModelDraft>(() => draftOf(view.settings));
  const [reloading, setReloading] = useState(false);
  const { changes, invalid } = readDraft(draft, view);
  const has = (name: ModelSetting) => view.supported.includes(name);
  const number = (value: number) => new Intl.NumberFormat(language).format(value);
  const set = (name: ModelSetting, value: string) => setDraft((before) => ({ ...before, [name]: value }));
  const loads = LOAD_SETTINGS.some((name) => name in changes);
  const dirty = Object.keys(changes).length > 0;

  const wanted = invalid.includes('contextLength') ? '' : draft.contextLength || String(view.defaults.contextLength);
  const [asked] = useDebouncedValue(`contextLength=${wanted}${draft.gpu ? `&gpu=${draft.gpu}` : ''}`, { wait: 500 });
  const estimate = useQuery({
    queryKey: ['model-estimate', provider.id, view.model, asked],
    queryFn: () => api<{ estimate: MemoryEstimate | null }>(`${path}/estimate?model=${encodeURIComponent(view.model)}&${asked}`),
    enabled: has('keepMinutes') && Boolean(wanted), staleTime: 60_000,
  }).data?.estimate;

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ reload: boolean }>(path, { method: 'PUT', body: { model: view.model, ...body } }),
    onSuccess: async ({ reload }) => {
      if (reload) {
        await setup.status.refetch();
        setReloading(true);
        return;
      }
      toast.success(t('model.saved'));
      onClose();
    },
  });

  const job = setup.status.data?.job;
  const working = busy || save.isPending || job?.state === 'working';
  const finished = reloading && !setup.status.isFetching && job?.state === 'done';
  useEffect(() => {
    if (!finished) return;
    void client.invalidateQueries({ queryKey: ['local-providers'] });
    toast.success(t('model.saved'));
    onClose();
  }, [finished, client, onClose, t]);

  function field(name: ModelSetting, hint: ReactNode, control: ReactNode) {
    const range = name in RANGES ? RANGES[name as keyof typeof RANGES] : undefined;
    return (
      <div key={name} className="space-y-1.5">
        <Label htmlFor={`${id}-${name}`}>{t(`model.${name}` as 'model.gpu')}</Label>
        {control}
        {invalid.includes(name) && range ? (
          <p id={`${id}-${name}-hint`} role="alert" className="text-destructive text-xs">
            {t('model.invalid', { least: number(range[0]), most: number(name === 'contextLength' ? view.maxContext ?? range[1] : range[1]) })}
          </p>
        ) : hint ? <p id={`${id}-${name}-hint`} className="text-muted-foreground text-xs">{hint}</p> : null}
      </div>
    );
  }
  const input = (name: ModelSetting, hint?: ReactNode, placeholder = t('model.default')) => field(name, hint, (
    <Input id={`${id}-${name}`} inputMode="decimal" autoComplete="off" value={draft[name] ?? ''} placeholder={placeholder}
      aria-invalid={invalid.includes(name) || undefined} aria-describedby={`${id}-${name}-hint`} onChange={(event) => set(name, event.target.value)} />
  ));
  const choice = (name: ModelSetting, hint: ReactNode, options: [string, string][]) => field(name, hint, (
    <Select value={draft[name] || DEFAULT} onValueChange={(value) => set(name, value === DEFAULT ? '' : value)}>
      <SelectTrigger id={`${id}-${name}`} className="w-full" aria-describedby={`${id}-${name}-hint`}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
    </Select>
  ));

  return (
    <form className="contents" noValidate onSubmit={(event) => {
      event.preventDefault();
      if (dirty && !invalid.length && !working) save.mutate({ settings: changes });
    }}>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-1 py-1">
        {has('contextLength') && (
          <fieldset className="space-y-4">
            <legend className="mb-3 font-medium text-sm">{t('model.load')}</legend>
            {input('contextLength', <>
              {view.maxContext ? t('model.contextHint', { max: number(view.maxContext) }) : t('model.contextHintOpen')}
              {view.notes !== undefined && !('contextLength' in changes) && ` ${t('model.notes', { n: number(view.notes) })}`}
            </>, t('model.defaultValue', { value: number(view.defaults.contextLength) }))}
            <div className="grid gap-4 sm:grid-cols-2">
              {has('gpu') && choice('gpu', undefined, [[DEFAULT, t('model.gpuAuto')], ['1', t('model.gpuAll')],
                ...['0.75', '0.5', '0.25'].map((value): [string, string] => [value, new Intl.NumberFormat(language, { style: 'percent' }).format(Number(value))]), ['0', t('model.gpuNone')]])}
              {has('keepMinutes') && input('keepMinutes', t('model.keepHint'), t('model.defaultValue', { value: view.defaults.keepMinutes }))}
            </div>
            <p className={estimate && !estimate.allowed ? 'text-destructive text-sm' : 'text-muted-foreground text-sm'} role="status">
              {estimate ? t(estimate.allowed ? 'model.estimate' : 'model.estimateRefused', { size: filesize(estimate.bytes, language) })
                : view.sizeBytes ? t('model.fileSize', { size: filesize(view.sizeBytes, language) }) : null}
            </p>
          </fieldset>
        )}
        <fieldset className="space-y-4">
          <legend className="mb-3 font-medium text-sm">{t('model.answers')}</legend>
          {has('reasoning') && choice('reasoning', t('model.reasoningHint'), [[DEFAULT, view.defaults.reasoning
            ? t('model.defaultValue', { value: t(`model.reasoning.${view.defaults.reasoning}` as 'model.reasoning.low') }) : t('model.reasoning.default')],
            ...view.reasoning.map((level): [string, string] => [level, t(`model.reasoning.${level}` as 'model.reasoning.low')])])}
          <div className="grid gap-4 sm:grid-cols-2">
            {NUMBERS.filter(has).map((name) => input(name, name in HINTS ? t(HINTS[name as keyof typeof HINTS]) : undefined))}
          </div>
          {has('instructions') && field('instructions', t('model.instructionsHint'), (
            <Textarea id={`${id}-instructions`} placeholder={t('hint.instructions')} rows={3} maxLength={INSTRUCTIONS_LENGTH} value={draft.instructions ?? ''}
              aria-describedby={`${id}-instructions-hint`} onChange={(event) => set('instructions', event.target.value)} />
          ))}
        </fieldset>
      </div>
      {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
      {reloading && job?.state === 'failed' && (
        <p role="alert" className="text-destructive text-sm">{errorMessage(new ApiError(job.error))} {t('model.keptLast')}</p>
      )}
      {job?.state === 'working' ? <LocalJobProgress name={provider.label} job={job} onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending} />
        : loads && view.loaded && <p className="text-muted-foreground text-sm">{t('model.reload')}</p>}
      <DialogFooter className="gap-2 sm:justify-between">
        <Button type="button" variant="ghost" disabled={working || !Object.keys(view.settings).length} onClick={() => save.mutate({ reset: true })}>{t('model.reset')}</Button>
        <Button type="submit" disabled={!dirty || invalid.length > 0 || working}>{t(loads ? 'model.saveReload' : 'model.save')}</Button>
      </DialogFooter>
    </form>
  );
}
