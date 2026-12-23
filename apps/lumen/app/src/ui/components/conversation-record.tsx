import { Loading } from './loading';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { plainLines, plainStart } from '../../domain/plain-text';
import { passageText } from '../../retrieval/document';
import type { AskSource } from '../../generate/ask-context';
import { api } from '../api';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import type { StoredRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { useValueText } from './field-value';

export const recordQuery = (id: string) => queryOptions({
  queryKey: ['record', id],
  queryFn: () => api<StoredRecord>(`/api/records/${id}`),
});

/** The cited record as it is now: its collection, title and first filled fields. */
export function RecordPreview({ source }: { source: AskSource }) {
  const { t, collectionName, fieldLabel, errorMessage } = useI18n();
  const valueText = useValueText();
  const collection = useQuery(collectionsQuery).data?.find((item) => item.id === source.collectionId);
  const record = useQuery({ ...recordQuery(source.id), staleTime: 30_000, retry: false });
  const locator = source.passage;
  const passage = locator && record.data && collection
    ? plainLines(passageText(record.data, collection, locator)).join('\n') : '';
  const fields = collection && record.data
    // The first field is the title, and a relation holds ids rather than words.
    ? collection.fields.slice(1).filter((field) => field.type !== 'relation').flatMap((field) => {
        const value = plainStart(valueText(collection, field, record.data!.data[field.key]), 140);
        return value ? [{ key: field.key, label: fieldLabel(collection, field), value }] : [];
      }).slice(0, 3)
    : [];
  return (
    <div className="chat-preview">
      <p className="chat-preview-collection">
        <CollectionIcon collection={collection} />
        <span className="truncate">{collection ? collectionName(collection) : t('chat.source')}</span>
      </p>
      <p className="chat-preview-title">{source.title || t('records.untitled')}</p>
      {record.error
        ? <p className="text-destructive">{errorMessage(record.error)}</p>
        : record.isPending
          ? <Loading />
          : locator ? (
            <blockquote className="max-h-48 overflow-auto whitespace-pre-wrap break-words border-l-2 pl-3 text-sm">
              {passage || t('retrieval.changed')}
            </blockquote>
          ) : fields.length > 0 && (
            <dl>
              {fields.map((field) => (
                <div key={field.key}><dt>{field.label}</dt><dd>{field.value}</dd></div>
              ))}
            </dl>
          )}
    </div>
  );
}
