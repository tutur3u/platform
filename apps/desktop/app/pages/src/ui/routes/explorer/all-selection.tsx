import { Link } from '@tanstack/react-router';
import { Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { RecordSummary } from '../../../mind/explorer';
import { api } from '../../api';
import { SelectionBar } from '../../components/selection-bar';
import { useI18n } from '../../i18n';
import { copyText } from '../../lib/clipboard';
import { downloadRecords } from '../../lib/download';
import { GRAPH_MOST, graphFocus } from '../../lib/graph-focus';
import { type CopyFormat, formatRecords, tagField } from '../../lib/records';
import { addTag } from '../../lib/save-changes';
import { useOpenChat } from '../../chat-api';
import { useRecordActions } from '../../lib/use-record-actions';
import { useInvalidate } from '../../queries';
import type { Collection, StoredRecord } from '../../types';

interface Part { collection: Collection; records: StoredRecord[] }

/** What can be done with selected records of several collections. The list holds only summaries, so whole records are read first. */
export function AllSelection({ rows, collections, onClear }: { rows: RecordSummary[]; collections: Collection[]; onClear: () => void }) {
  const { t, errorMessage, fieldLabel, collectionName } = useI18n();
  const invalidate = useInvalidate();
  const actions = useRecordActions(undefined);
  const startChat = useOpenChat();
  const used = collections.filter((collection) => rows.some((row) => row.collectionId === collection.id));

  const parts = () => Promise.all(used.map(async (collection): Promise<Part> => {
    const ids = rows.filter((row) => row.collectionId === collection.id).map((row) => row.id);
    // A few are read one by one, many from their collection at once.
    if (ids.length <= 20) return { collection, records: await Promise.all(ids.map((id) => api<StoredRecord>(`/api/records/${id}`))) };
    const wanted = new Set(ids);
    const { records } = await api<{ records: StoredRecord[] }>(`/api/collections/${collection.id}/records?limit=20000`);
    return { collection, records: records.filter((record) => wanted.has(record.id)) };
  }));
  const run = async (work: (read: Part[]) => Promise<void> | void) => {
    try { await work(await parts()); } catch (error) { toast.error(errorMessage(error)); }
  };

  const copy = (format: CopyFormat) => run(async (read) => {
    const texts = read.map(({ collection, records }) => formatRecords(collection, records.map((record) => record.data), format, (field) => fieldLabel(collection, field)));
    const text = format === 'json' && texts.length > 1 ? JSON.stringify(texts.flatMap((item) => JSON.parse(item) as unknown), null, 2) : texts.join('\n\n');
    if (await copyText(text)) toast.success(t('records.copied', { n: rows.length }));
    else toast.error(t('error.clipboard'));
  });
  // Collections have different fields, so each one is a file of its own.
  const save = (format: 'csv' | 'json') => run((read) => {
    for (const { collection, records } of read) downloadRecords(collection, records, format);
    toast.success(read.length > 1 ? t('ex.exportedFiles', { n: rows.length, files: read.length }) : t('records.exportedSelection', { n: rows.length }));
  });
  const tag = (next: string) => run(async (read) => {
    let changed = 0;
    for (const { collection, records } of read) {
      const field = tagField(collection.fields);
      if (!field) continue;
      for (const record of records) {
        await addTag(record, field, next);
        changed += 1;
      }
    }
    await invalidate();
    toast.success(t('records.tagged', { n: changed, tag: next }));
  });

  const ids = rows.map((row) => row.id);
  const focus = rows.length > 0 ? graphFocus(ids) : undefined;
  const inside = <><Waypoints aria-hidden="true" />{t('ex.showInGraph')}</>;
  return (
    <SelectionBar count={rows.length} canTag={used.some((collection) => tagField(collection.fields))}
      onClear={onClear} onCopy={(format) => void copy(format)} onExport={(format) => void save(format)} onTag={(next) => void tag(next)}
      onDuplicate={() => void actions.duplicate(rows)}
      onAsk={() => void startChat({ kind: 'records', ids: ids.slice(0, 200) }, used.length === 1 ? collectionName(used[0]!) : t('ex.allRecords')).catch((error) => toast.error(errorMessage(error)))}
      onDelete={() => { void actions.remove(rows); onClear(); }}
      graph={focus && (rows.length > GRAPH_MOST
        ? <Button size="sm" variant="ghost" disabled title={t('ex.graphMost', { n: GRAPH_MOST })}>{inside}</Button>
        : <Button asChild size="sm" variant="ghost"><Link to="/graph" search={focus}>{inside}</Link></Button>)} />
  );
}
