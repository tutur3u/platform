import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import type { LinkedRecord } from '../types';
import { CollectionIcon } from './collection-icon';

/** A record's title with its dataset's icon, opening the record. */
export function RecordLink({ record, className, plain, children }: { record: LinkedRecord; className?: string; /** Part of a sentence: the words alone, which may wrap. */ plain?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  const collections = useQuery(collectionsQuery);
  return (
    <Link to="/c/$collectionId" params={{ collectionId: record.collectionId }} search={{ record: record.id }} title={record.title}
      className={cn(plain ? 'rounded-sm' : 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md align-bottom', 'font-medium hover:underline', className)}>
      {plain ? children : <>
        <CollectionIcon collection={collections.data?.find((item) => item.id === record.collectionId)} className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{record.title || t('records.untitled')}</span>
      </>}
    </Link>
  );
}
