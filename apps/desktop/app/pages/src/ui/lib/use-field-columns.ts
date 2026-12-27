import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { allRecordsQuery } from '../explorer-api';
import { useI18n } from '../i18n';
import type { Collection, StoredRecord } from '../types';
import { type Column, fieldColumns } from './explorer-query';

const NONE: Column<StoredRecord>[] = [];

/** A collection's fields as columns to filter and sort by, in the person's words. Explorer and live blocks share them. */
export function useFieldColumns(collection: Collection | undefined) {
  const { t, fieldLabel, optionLabel } = useI18n();
  const relations = collection?.fields.some((field) => field.type === 'relation') ?? false;
  const titles = useQuery({ ...allRecordsQuery, enabled: relations }).data?.records;
  return useMemo(() => {
    if (!collection) return NONE;
    const names = new Map(titles?.map((item) => [item.id, item.title]));
    return fieldColumns(collection, {
      field: (field) => fieldLabel(collection, field), option: (option) => optionLabel(collection, option), record: (id) => names.get(id) || t('records.untitled'),
      yes: t('app.yes'), no: t('app.no'), changed: t('ex.changed'), created: t('ex.created'),
    });
  }, [collection, titles, fieldLabel, optionLabel, t]);
}
