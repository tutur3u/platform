import { useQuery } from '@tanstack/react-query';
import { WandSparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { NO_MODEL } from '../../../local-ai/catalog';
import { useI18n } from '../../i18n';
import { abortableWait, datasetTitles, generateBatch, saveGenerated, saveReviewed } from '../../lib/populate/api';
import { normalizeSettings, planBatches, plannedRecords, type PopulateSettings } from '../../lib/populate/plan';
import {
  markSaved, populateModels, populateStore, readSettings, rememberPopulateModel, saveRun, writeSettings,
  type PopulateRunRecord, type PreferenceStore,
} from '../../lib/populate/provenance';
import { populateRunning, startPopulateRun, type RunHandle, type RunState } from '../../lib/populate/runner';
import { collectionsQuery, metaQuery, useInvalidate } from '../../queries';
import { settingsQuery } from '../../settings-api';
import type { ProviderInfo } from '../../types';
import { PopulateForm, type PopulateTarget } from './populate-form';
import { PopulateHistory } from './populate-history';
import { PopulateProgress } from './populate-progress';
import { PopulateReview } from './populate-review';
import { PopulateSummary } from './populate-summary';
import { usePopulateText } from './use-populate-text';

type Phase = 'form' | 'running' | 'finished' | 'saved' | 'history';

/** Sources that can actually write records now: connected models, not the offline samples. */
export const populateProviders = (providers: ProviderInfo[]) => providers.filter((item) => item.ready && item.id !== 'sample');

function firstProvider(providers: ProviderInfo[], store: PreferenceStore, preferred?: string | null) {
  if (preferred === NO_MODEL) return '';
  return (providers.find((item) => item.id === preferred) ?? providers.find((item) => item.id === store.read('lumen.populate.provider')) ?? providers[0])?.id ?? '';
}

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void; collectionId?: string };

export function PopulateDialog(props: DialogProps) {
  const meta = useQuery(metaQuery);
  const dataDir = meta.data?.dataDir;
  const [folder, setFolder] = useState<{ dataDir?: string; store: PreferenceStore }>();
  useEffect(() => {
    let current = true;
    void populateStore(dataDir).then((store) => {
      if (current) setFolder({ dataDir, store });
    });
    return () => { current = false; };
  }, [dataDir]);

  // Unmount the old form and cancel its work before displaying another folder.
  if (!props.open || !folder || folder.dataDir !== dataDir) return null;
  return <FolderDialog {...props} store={folder.store} providers={populateProviders(meta.data?.providers ?? [])} />;
}

function FolderDialog({ open, onOpenChange, collectionId, store, providers }: DialogProps & {
  store: PreferenceStore;
  providers: ProviderInfo[];
}) {
  const { p, language } = usePopulateText();
  const { t, errorMessage } = useI18n();
  const formId = useId();
  const invalidate = useInvalidate();
  const collectionList = useQuery(collectionsQuery).data ?? [];
  const collections = useMemo(() => new Map(collectionList.map((item) => [item.id, item])), [collectionList]);
  const defaults = useQuery(settingsQuery).data?.values;

  const [settings, setSettings] = useState<PopulateSettings>(() => readSettings(store));
  const [scope, setScope] = useState<PopulateTarget['scope']>(collectionId ? 'dataset' : 'all');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [chosenProvider, setChosenProvider] = useState<string>();
  const [typedModel, setTypedModel] = useState<string>();
  const [phase, setPhase] = useState<Phase>('form');
  const [run, setRun] = useState<RunState | null>(null);
  const [selection, setSelection] = useState<boolean[]>([]);
  const [saving, setSaving] = useState(false);
  const [record, setRecord] = useState<PopulateRunRecord | null>(null);
  const handle = useRef<RunHandle | null>(null);
  const reviewSave = useRef<AbortController | null>(null);

  // Closing the dialog, or leaving the page, ends the run: nothing spends in the background.
  useEffect(() => () => {
    handle.current?.cancel();
    reviewSave.current?.abort();
  }, []);

  const providerId = chosenProvider ?? firstProvider(providers, store, defaults?.['default.generate.provider']);
  const provider = providers.find((item) => item.id === providerId);
  const modelHistory = populateModels(providerId, store);
  const model = typedModel ?? ((defaults?.['default.generate.provider'] === providerId && defaults?.['default.generate.model']) || modelHistory[0] || provider?.defaultModel || '');
  const allIds = collectionList.map((item) => item.id);
  const targets = scope === 'dataset' && collectionId ? [collectionId] : (picked ?? allIds).filter((id) => collections.has(id));
  const preview = planBatches(normalizeSettings(settings), targets.length ? targets : ['preview'], language, 1);
  const canStart = Boolean(provider && model.trim() && targets.length && phase === 'form' && !saving);

  const start = () => {
    if (!canStart || !provider) return;
    if (populateRunning()) {
      toast.error(p('populate.busy'));
      return;
    }
    const clean = normalizeSettings(settings);
    const modelName = model.trim();
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    const batches = planBatches(clean, targets, language, seed);
    const runId = crypto.randomUUID();
    const runTargets = [...targets];
    let current: RunHandle;
    try {
      current = startPopulateRun({
        batches,
        settings: clean,
        deps: {
          fields: (id) => collections.get(id)?.fields ?? [],
          existingTitles: (id) => datasetTitles(id, store),
          generate: (input, signal, onRecord) => generateBatch({ provider: provider.id, model: modelName }, input, signal, onRecord),
          save: clean.saveMode === 'auto' ? (id, items) => saveGenerated(id, items, modelName) : undefined,
          wait: abortableWait,
          now: Date.now,
          onUpdate: setRun,
        },
      });
    } catch {
      toast.error(p('populate.busy'));
      return;
    }
    handle.current = current;
    setSettings(writeSettings(clean, store));
    rememberPopulateModel(provider.id, modelName, store);
    setPhase('running');
    void current.done.then((final) => {
      handle.current = null;
      const entry = saveRun({
        id: runId,
        startedAt: final.startedAt,
        finishedAt: final.finishedAt ?? Date.now(),
        provider: provider.label,
        model: modelName,
        scope: collectionId && scope === 'dataset' ? 'dataset' : 'all',
        collectionIds: runTargets,
        reason: final.reason ?? 'complete',
        settings: clean,
        summary: final.summary!,
        records: final.kept.map(({ id, collectionId, industry, batch, title }) => ({ id, collectionId, industry, batch, title })),
      }, store);
      setRecord(entry);
      setRun(final);
      setSelection(final.kept.map(() => true));
      if (clean.saveMode === 'auto') {
        if (final.counts.kept) void invalidate();
        setPhase('saved');
      } else setPhase('finished');
    }, (error: unknown) => {
      handle.current = null;
      setPhase('form');
      toast.error(errorMessage(error));
    });
  };

  const accept = async () => {
    if (!run || !record || saving || reviewSave.current) return;
    const controller = new AbortController();
    reviewSave.current = controller;
    setSaving(true);
    const { saved, failed, lastError } = await saveReviewed(run.kept, selection, record.model, controller.signal);
    markSaved(record.id, saved, store);
    reviewSave.current = null;
    setSaving(false);
    if (saved.length) void invalidate();
    if (controller.signal.aborted) return;
    if (failed) toast.error(p('populate.savedPartly', { n: saved.length, failed }), { description: errorMessage(lastError) });
    else toast.success(p('populate.saved', { n: saved.length }));
    if (saved.length || !failed) setPhase('saved');
  };

  const close = (next: boolean) => {
    if (!next) {
      handle.current?.cancel();
      reviewSave.current?.abort();
    }
    onOpenChange(next);
  };

  const keyboard = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (phase === 'form') start();
    else if (phase === 'finished' && selection.some(Boolean)) void accept();
  };

  const providerLabel = record?.provider ?? provider?.label ?? '';

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto sm:max-w-3xl" onKeyDown={keyboard}>
        <DialogHeader className="min-w-0 text-left">
          <DialogTitle className="flex items-center gap-2 pr-6">
            <WandSparkles className="size-5 text-muted-foreground" aria-hidden="true" />
            {p('populate.title')}
          </DialogTitle>
          <DialogDescription>{p('populate.description')}</DialogDescription>
        </DialogHeader>

        {phase === 'form' && (
          <PopulateForm
            formId={formId}
            settings={settings}
            onSettings={setSettings}
            target={{ scope, home: collectionId, picked: picked ?? allIds }}
            onTarget={(next) => { setScope(next.scope); setPicked(next.picked); }}
            collections={collectionList}
            providers={providers}
            providerId={providerId}
            onProvider={(id) => { setChosenProvider(id); setTypedModel(undefined); }}
            model={model}
            modelHistory={modelHistory}
            onModel={setTypedModel}
            planned={{ records: plannedRecords(preview), batches: preview.length }}
            onSubmit={start}
          />
        )}
        {phase === 'running' && run && <PopulateProgress state={run} collections={collections} />}
        {phase === 'finished' && run && (
          <div className="space-y-6">
            <PopulateReview records={run.kept} picked={selection} onPicked={setSelection} collections={collections} />
            {run.summary && <PopulateSummary summary={run.summary} reason={run.reason ?? 'complete'} error={run.error} provider={providerLabel} model={record?.model ?? model} collections={collections} />}
          </div>
        )}
        {phase === 'saved' && run?.summary && (
          <PopulateSummary summary={run.summary} reason={run.reason ?? 'complete'} error={run.error} provider={providerLabel} model={record?.model ?? model} collections={collections} />
        )}
        {phase === 'history' && <PopulateHistory collections={collections} store={store} />}

        <DialogFooter className="gap-2 sm:items-center">
          {phase === 'form' && (
            <>
              <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => setPhase('history')}>{p('populate.recent')}</Button>
              <Button type="button" variant="outline" onClick={() => close(false)}>{t('app.cancel')}</Button>
              <Button type="submit" form={formId} disabled={!canStart} title={p('populate.shortcut')}>
                <WandSparkles aria-hidden="true" />
                {p('populate.start')}
              </Button>
            </>
          )}
          {phase === 'running' && (
            <>
              <p className="text-muted-foreground text-xs sm:mr-auto">{p('populate.closeRunning')}</p>
              <Button type="button" variant="outline" disabled={run?.status === 'stopping'} onClick={() => handle.current?.stop()}>{p('populate.stop')}</Button>
              <Button type="button" variant="destructive" onClick={() => handle.current?.cancel()}>{p('populate.cancel')}</Button>
            </>
          )}
          {phase === 'finished' && (
            <>
              <Button type="button" variant="ghost" onClick={() => setPhase('form')} disabled={saving}>{p('populate.back')}</Button>
              <Button type="button" onClick={() => void accept()} disabled={saving || !selection.some(Boolean)} title={p('populate.shortcut')}>
                {p('populate.add', { n: selection.filter(Boolean).length })}
              </Button>
            </>
          )}
          {(phase === 'saved' || phase === 'history') && (
            <>
              <Button type="button" variant="ghost" onClick={() => setPhase('form')}>{p('populate.back')}</Button>
              <Button type="button" onClick={() => close(false)}>{p('populate.done')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
