import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useCallback, useState } from 'react';
import type { ConvertUndo } from '../../../data/convert';
import { api, ApiError } from '../../api';
import { ConvertDialog } from '../../components/convert-dialog';
import { GenerateDialog, type GenerateMode, type GenerateResult } from '../../components/generate-dialog';
import { useI18n } from '../../i18n';
import { downloadRecords } from '../../lib/download';
import { recordDrafts } from '../../lib/record-drafts';
import { type Changes, changesOf, saveChanges } from '../../lib/save-changes';
import { useSaved } from '../../lib/undo-edit';
import { useRecordActions } from '../../lib/use-record-actions';
import { usd } from '../../model-catalog-api';
import { openNew, useNew } from '../../new-things';
import { metaQuery, useCreateRecords, useInvalidate } from '../../queries';
import type { Collection, RecordData, StoredRecord } from '../../types';
import { RecordPlace } from './record-place';

type Dialog = { name: 'none' } | { name: 'generate'; mode: GenerateMode } | { name: 'convert'; records: StoredRecord[] };

/** Everything that can be done with the records of one collection: open, add, save, generate, rewrite, convert, delete. */
export function useRecordWork({ collection, collections, recent, record, order, onOpen, onLinked, onTag, onConverted }: {
  collection: Collection; collections: Collection[];
  /** Records the generator can take as examples. */
  recent: StoredRecord[];
  /** The open record. */
  record?: StoredRecord;
  /** Ids in the order they are shown, for previous and next. */
  order: string[];
  onOpen: (id: string | undefined) => void;
  /** Opens a connected record of any collection here, instead of in its own collection. */
  onLinked?: (id: string) => void;
  onTag: (tag: string) => void;
  onConverted?: () => void;
}): {
  busy: boolean;
  highlighted: Set<string>;
  highlight: (records: StoredRecord[]) => void;
  add: () => void;
  generate: (examples?: StoredRecord[]) => void;
  convert: (records: StoredRecord[]) => void;
  save: (record: StoredRecord, edit: Changes, model?: string) => Promise<boolean>;
  actions: ReturnType<typeof useRecordActions>;
  view: ReactNode;
} {
  const { t, language, errorMessage, collectionName } = useI18n();
  const navigate = useNavigate();
  const meta = useQuery(metaQuery);
  const invalidate = useInvalidate();
  const create = useCreateRecords(collection.id, 'generate');
  const [dialog, setDialog] = useState<Dialog>({ name: 'none' });
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const highlight = useCallback((created: StoredRecord[]) => {
    setHighlighted(new Set(created.map((item) => item.id)));
    setTimeout(() => setHighlighted(new Set()), 8_000);
  }, []);
  const actions = useRecordActions(collection, highlight);
  const { thing: making } = useNew();
  const add = () => openNew({ kind: 'record', collection: collection.id, onCreated: (created) => { highlight([created]); onOpen(created.id); } });
  const close = () => setDialog({ name: 'none' });
  const generate = (examples?: StoredRecord[]) => setDialog({ name: 'generate', mode: { kind: 'create', ...(examples ? { examples } : {}) } });

  const saved = useSaved();
  /** Saves some fields. What cannot be saved waits as unsaved text in the record, where both versions are shown. */
  const save = useCallback(async (item: StoredRecord, edit: Changes, model?: string) => {
    try {
      const stored = await saveChanges(item.id, edit, model);
      await invalidate();
      saved(stored, edit.base);
      return true;
    } catch (error) {
      // Kept as unsaved text, what a model wrote would count as typed. The suggestion itself stays open.
      if (error instanceof ApiError && error.code === 'text_hidden') { toast.error(errorMessage(error)); return false; }
      const kept = recordDrafts.get(item.id);
      recordDrafts.put(item.id, { values: { ...kept.values, ...edit.changes }, base: { ...edit.base, ...kept.base } });
      toast.error(errorMessage(error), {
        description: t('record.draftKept', { name: String(item.data[collection.fields[0]!.key] ?? '') || t('records.untitled') }),
        action: { label: t('convert.open'), onClick: () => onOpen(item.id) }, duration: 12_000,
      });
      await invalidate();
      return false;
    }
  }, [invalidate, t, errorMessage, collection, onOpen, saved]);

  const unconvert = async (undo: ConvertUndo) => {
    try {
      const restored = await api<StoredRecord[]>('/api/records/undo-convert', { method: 'POST', body: undo });
      toast.success(restored.length ? t('records.restored', { n: restored.length }) : t('records.deleted', { n: undo.created.length }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      await invalidate();
    }
  };

  /** Follows a run to its end in a toast, which stays when the dialog is closed. */
  const follow = (run: Promise<GenerateResult & { saved?: boolean }>) => {
    const id = toast.loading(t('generate.running'));
    run.then(
      (result) => {
        if (result.saved) {
          void invalidate();
          toast.success(t('generate.done', { n: result.items.length }), { id, description: [
            result.skipped ? t('generate.skipped', { n: result.skipped }) : '',
            result.usage?.costUsd == null ? '' : t('usage.estimate', { amount: usd(result.usage.costUsd, language) }),
          ].filter(Boolean).join(' · ') || undefined });
        } else toast.success(t('generate.ready', { n: result.items.length }), { id, duration: 3_000 });
      },
      // The dialog is still open and says what happened. Closing it stops the run.
      () => toast.dismiss(id)
    );
  };

  const accept = async (mode: GenerateMode, items: RecordData[], model: string) => {
    if (mode.kind === 'rewrite') return save(mode.record, changesOf(mode.record.data, { ...mode.record.data, ...items[0] }), model);
    try {
      const created = await create.mutateAsync({ items, model });
      highlight(created);
      const action = 'underline-offset-2 hover:underline';
      toast.success(t('generate.done', { n: created.length }), {
        duration: 10_000,
        action: { label: t('app.undo'), onClick: () => void actions.remove(created) },
        description: (
          <span className="mt-1 flex gap-3">
            <button type="button" className={action} onClick={() => created[0] && onOpen(created[0].id)}>{t('generate.view')}</button>
            <button type="button" className={action} onClick={() => downloadRecords(collection, created, 'csv')}>{t('generate.export')}</button>
            <button type="button" className={action} onClick={() => generate(created.slice(0, 3))}>{t('generate.more')}</button>
          </span>
        ),
      });
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  };

  const position = record ? order.indexOf(record.id) : -1;
  const view = (
    <>
      <RecordPlace
        collection={collection}
        record={record}
        onClose={() => onOpen(undefined)}
        previous={position > 0 ? order[position - 1] : undefined}
        next={position >= 0 && position < order.length - 1 ? order[position + 1] : undefined}
        onNavigate={onOpen}
        onLinked={onLinked}
        onTag={onTag}
        actions={{
          moreLikeThis: (item) => generate([item]),
          rewrite: (item) => setDialog({ name: 'generate', mode: { kind: 'rewrite', record: item } }),
          convert: (records) => setDialog({ name: 'convert', records }),
        }}
        recordActions={actions}
      />
      {dialog.name === 'generate' && <GenerateDialog open onOpenChange={(open) => !open && close()} collection={collection} providers={meta.data?.providers ?? []}
        recent={recent} mode={dialog.mode} onAccept={(items, model) => accept(dialog.mode, items, model)} onRun={follow} />}
      {dialog.name === 'convert' && <ConvertDialog open onOpenChange={(open) => !open && close()} source={collection} records={dialog.records} collections={collections}
        onConverted={(target, created, moved, undo) => {
          onConverted?.();
          if (record && undo.removed.some(({ id }) => id === record.id)) onOpen(undefined);
          toast.success(t(moved ? 'convert.moved' : 'convert.copied', { n: created.length, name: collectionName(target) }), {
            duration: 12_000,
            action: { label: t('app.undo'), onClick: () => void unconvert(undo) },
            description: <button type="button" className="mt-1 underline-offset-2 hover:underline"
              onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: target.id }, search: {} })}>{t('convert.open')}</button>,
          });
        }} />}
    </>
  );
  return { busy: dialog.name !== 'none' || Boolean(making), highlighted, highlight, add, generate, convert: (records) => setDialog({ name: 'convert', records }), save, actions, view };
}
