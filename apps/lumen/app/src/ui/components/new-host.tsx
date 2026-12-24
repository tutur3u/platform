import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { useSearchPart } from '../lib/list-state';
import { todayIso } from '../lib/records';
import { useRecordActions } from '../lib/use-record-actions';
import { closeNew, useNew } from '../new-things';
import { collectionsQuery, recordsQuery, useCreateRecords } from '../queries';
import { LIMITS } from '../../domain/fields';
import { Editor } from '../routes/calendar/editor';
import type { RecordData, StoredRecord } from '../types';
import { AddData, type IntakeDraft } from './add-data';
import { DatasetDialog } from './dataset-dialog';
import { NewRecord } from './new-record';
import { NewRelationship } from './new-relationship';
import { RecordFrame } from './record-frame';

/** Says that a record is there, with ways to open it and to take it back. The page stays where it is. */
export function useMade() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const actions = useRecordActions(undefined);
  return (record: StoredRecord, title: string) => toast.success(t('records.created'), {
    description: title || undefined, duration: 8_000,
    action: { label: t('app.undo'), onClick: () => void actions.remove([record]) },
    cancel: { label: t('convert.open'), onClick: () => void navigate({ to: '/c/$collectionId', params: { collectionId: record.collectionId }, search: { record: record.id } }) },
  });
}

/** Whatever is being made, over the page it was asked for from. */
export function NewHost() {
  const { thing } = useNew();
  const { t } = useI18n();
  const navigate = useNavigate();
  const path = useRouterState({ select: ({ location }) => location.pathname });
  const collections = useQuery(collectionsQuery).data ?? [];
  const made = useMade();
  const show = useSearchPart<{ record?: string }>();
  const record = thing?.kind === 'record' ? thing : undefined;
  const collection = record && (collections.find((item) => item.id === record.collection) ?? collections[0]);
  const created = (item: StoredRecord) => {
    closeNew();
    if (record?.onCreated && item.collectionId === record.collection) { toast.success(t('records.created')); record.onCreated(item); }
    else if (path === `/c/${item.collectionId}`) {
      toast.success(t('records.created'));
      show({ record: item.id }, true);
    } else made(item, String(item.data[collections.find(({ id }) => id === item.collectionId)?.fields[0]?.key ?? ''] ?? ''));
  };
  const intake = useMemo((): IntakeDraft | undefined => thing?.kind === 'data' ? thing.name ? { text: thing.name } : { mode: 'file' } : undefined, [thing]);
  return (
    <>
      <RecordFrame open={Boolean(collection)} onClose={closeNew}>
        {collection && <NewRecord key={collection.id} collection={collection} name={record?.name} onCreated={created} onClose={closeNew} />}
      </RecordFrame>
      {thing?.kind === 'event' && <NewEvent name={thing.name} day={thing.day ?? todayIso()} />}
      {thing?.kind === 'relationship' && <NewRelationship from={thing.from} name={thing.name} onClose={closeNew} />}
      <DatasetDialog open={thing?.kind === 'dataset'} name={thing?.name} onOpenChange={(open) => { if (!open) closeNew(); }} />
      <AddData draft={intake} collection={thing?.kind === 'data' ? thing.collection : undefined} close={closeNew}
        onReview={(input) => { closeNew(); void navigate({ to: '/explorer/sources', search: { input } }); }} />
    </>
  );
}

/** The calendar's own form, on any page. */
function NewEvent({ name, day }: { name?: string; day: string }) {
  const { errorMessage } = useI18n();
  const tasks = useQuery(recordsQuery('default-tasks', '', LIMITS.records)).data?.records ?? [];
  const create = useCreateRecords('default-events');
  const made = useMade();
  const [start] = useState<RecordData>({ start_date: day, end_date: day });
  return (
    <Editor data={start} name={name} tasks={tasks} busy={create.isPending} error={create.error ? errorMessage(create.error) : ''} close={closeNew} remove={closeNew}
      save={(data) => create.mutate([data], { onSuccess: ([item]) => { closeNew(); if (item) made(item, String(data.title)); } })} />
  );
}
