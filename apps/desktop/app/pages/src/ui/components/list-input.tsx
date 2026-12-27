import { listField } from '../../domain/value-lists';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordValue } from '../types';
import { LineRows } from './line-rows';
import { LinkedList } from './linked-list';

/** A field that holds several values, edited one by one as in My profile. */
export function ListInput({ id, collection, field, text, entry, onChange }: { id: string; collection: Collection; field: Field; text: string; entry?: string; onChange: (value: RecordValue) => void }) {
  const { t, fieldLabel } = useI18n();
  const kind = listField(collection.id, field.key);
  const shared = { id, value: text, label: fieldLabel(collection, field), onChange, place: entry ? { record: entry, field: field.key } : undefined };
  if (kind === 'people') return <LinkedList {...shared} what="people" placeholder={t('hint.organization.people')} />;
  if (kind === 'projects') return <LinkedList {...shared} what="projects" placeholder={t('org.hint.projects')} />;
  return <LineRows {...shared} names placeholder={t('org.hint.other_names')} />;
}
