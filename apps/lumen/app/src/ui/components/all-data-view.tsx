import { Loading } from './loading';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Search } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { collectionsQuery, titlesQuery } from '../queries';
import { dataRoute } from '../router';
import { CollectionIcon } from './collection-icon';
import { DataFrame } from './data-frame';
import { PopulateButton } from './populate/populate-button';

export function AllDataView() {
  const search = dataRoute.useSearch();
  return <DataFrame search={search} processed={<ProcessedRecords />} />;
}

function ProcessedRecords() {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery);
  const [q, setQuery] = useState('');
  const [search] = useDebouncedValue(q, { wait: 200 });
  const [limit, setLimit] = useState(100);
  const records = useQuery(titlesQuery(search, undefined, limit));
  return (
    <div className="space-y-3 px-4 pb-6 md:px-6">
      <div className="flex max-w-xs items-center gap-2">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input value={q} onChange={(event) => setQuery(event.target.value)} aria-label={t('records.search')} placeholder={t('records.search')} />
      </div>
      {records.isPending && <Loading />}
      {records.data?.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-6">
          <p className="text-muted-foreground text-sm">{t('data.processedEmpty')}</p>
          {!search && <PopulateButton size="sm" />}
        </div>
      )}
      {Boolean(records.data?.length) && (
        <ul className="divide-y rounded-xl border bg-card">
          {records.data?.map((record) => {
            const collection = collections.data?.find((item) => item.id === record.collectionId);
            return <li key={record.id}>
              <Link className="flex min-w-0 items-center gap-2 px-3 py-2 hover:bg-accent" to="/c/$collectionId" params={{ collectionId: record.collectionId }} search={{ record: record.id }}>
                {collection && <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{record.title || t('records.untitled')}</span>
                {collection && <span className="max-w-28 shrink-0 truncate text-muted-foreground text-xs">{collectionName(collection)}</span>}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>;
          })}
        </ul>
      )}
      {records.data?.length === limit && limit < 5_000 && <button type="button" className="text-sm underline" onClick={() => setLimit(limit + 100)}>{t('records.more')}</button>}
    </div>
  );
}
