import { DateText } from './date-text';
import { Loading } from './loading';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FileText, Search } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { InputStatus } from '../../data/raw-types';
import { rawListQuery } from '../data-api';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import { INPUT_STATES } from '../routes/explorer/search';
import { DatasetLens } from './data-lens';
import { filesize } from './local-job-progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const STATUSES = INPUT_STATES;

const EVERY = 'every';

/** The original of everything added by hand, before and after it became a record. */
export function RawDataView({ others, collection, state, onCollection, onState, onOpen }: {
  /** Whether something was added by hand that has no original here, so an empty list does not mean that nothing was added. */
  others: boolean;
  collection?: string; state?: InputStatus;
  onCollection: (id: string | undefined) => void; onState: (state: InputStatus | undefined) => void; onOpen: (id: string) => void;
}) {
  const { t, language, collectionName, errorMessage } = useI18n();
  const collections = useQuery(collectionsQuery).data ?? [];
  const [text, setText] = useState('');
  const status = state ?? '';
  const setStatus = (value: InputStatus | '') => onState(value || undefined);
  const [q] = useDebouncedValue(text, { wait: 200 });
  const raw = useQuery(rawListQuery(collection, q, status));
  // While other choices are read, the list still shows the ones before.
  const narrowed = Boolean(collection || q || status) || raw.isPlaceholderData;
  const count = raw.data?.counts.review ?? 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={status === 'review' ? 'secondary' : 'outline'} aria-pressed={status === 'review'} onClick={() => setStatus(status === 'review' ? '' : 'review')}>
          {t('data.needsReview', { n: count })}
        </Button>
        {STATUSES.slice(1).filter((item) => raw.data?.counts[item]).map((item) => (
          <Button key={item} size="sm" aria-pressed={status === item} variant={status === item ? 'secondary' : 'ghost'} onClick={() => setStatus(status === item ? '' : item)}>
            {t(`data.status.${item}`)} {raw.data?.counts[item]}
          </Button>
        ))}
        <Select value={collection ?? EVERY} onValueChange={(value) => onCollection(value === EVERY ? undefined : value)}>
          <SelectTrigger className="h-9 w-44 sm:ml-auto" aria-label={t('ex.collection')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERY}>{t('ex.everyCollection')}</SelectItem>
            {collections.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative min-w-0 grow basis-44 sm:max-w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" className="h-9 pl-8" value={text} onChange={(event) => setText(event.target.value)} placeholder={t('app.find')} aria-label={t('data.searchRaw')} />
        </div>
        {collection && <DatasetLens id={collection} />}
      </div>
      {raw.error && <p role="alert" className="text-destructive">{errorMessage(raw.error)}</p>}
      {raw.isPending && <Loading />}
      {raw.data?.items.length === 0 && (narrowed || !others) && <div className="grid justify-items-center gap-2 rounded-lg border p-10 text-center text-muted-foreground">
        <FileText className="size-6" aria-hidden="true" /><p className="text-sm">{t(narrowed ? 'data.rawEmpty' : 'data.rawNone')}</p>
      </div>}
      {Boolean(raw.data?.items.length) && (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {raw.data?.items.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => onOpen(item.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-2.5 text-left hover:bg-accent md:grid-cols-[minmax(0,2fr)_minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 truncate font-semibold text-sm" title={item.title}>{item.title || t('records.untitled')}</span>
                </span>
                <span className="hidden min-w-0 truncate text-muted-foreground text-xs md:block">{t(`data.kind.${item.kind}`)} · {filesize(item.bytes, language)}</span>
                <span className="hidden truncate text-muted-foreground text-xs md:block" title={item.origin}>{item.origin || t(`data.kind.${item.kind}`)}</span>
                <DateText className="hidden truncate text-muted-foreground text-xs md:block" value={item.ts} clock="minutes" />
                <span className="flex items-center gap-1">
                  <Badge variant={item.status === 'review' ? 'warning' : item.status === 'processed' ? 'success' : 'secondary'}>{t(`data.status.${item.status}`)}</Badge>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
