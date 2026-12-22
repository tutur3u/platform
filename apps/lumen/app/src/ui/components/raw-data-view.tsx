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
import { DatasetLens } from './data-lens';
import { filesize } from './local-job-progress';

const STATUSES = ['review', 'raw', 'processed', 'needs-extract', 'discarded'] as const;

export function RawDataView({ collection, onOpen }: { collection?: string; onOpen: (id: string) => void }) {
  const { t, language, errorMessage } = useI18n();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<InputStatus | ''>('');
  const [q] = useDebouncedValue(text, { wait: 200 });
  const raw = useQuery(rawListQuery(collection, q, status));
  const count = raw.data?.counts.review ?? 0;
  const time = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="space-y-3 px-4 pb-6 md:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={status === 'review' ? 'secondary' : 'outline'} aria-pressed={status === 'review'} onClick={() => setStatus(status === 'review' ? '' : 'review')}>
          {t('data.needsReview', { n: count })}
        </Button>
        {STATUSES.slice(1).filter((item) => raw.data?.counts[item]).map((item) => (
          <Button key={item} size="sm" aria-pressed={status === item} variant={status === item ? 'secondary' : 'ghost'} onClick={() => setStatus(status === item ? '' : item)}>
            {t(`data.status.${item}`)} {raw.data?.counts[item]}
          </Button>
        ))}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <Search className="size-4 text-muted-foreground" aria-hidden="true" />
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder={t('data.searchRaw')} aria-label={t('data.searchRaw')} />
        </div>
        {collection && <DatasetLens id={collection} />}
      </div>
      {raw.error && <p role="alert" className="text-destructive">{errorMessage(raw.error)}</p>}
      {raw.isPending && <Loading />}
      {raw.data?.items.length === 0 && <div className="grid justify-items-center gap-2 rounded-xl border p-10 text-center text-muted-foreground">
        <FileText className="size-6" aria-hidden="true" /><p className="text-sm">{t('data.rawEmpty')}</p>
      </div>}
      {Boolean(raw.data?.items.length) && (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {raw.data?.items.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => onOpen(item.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-2.5 text-left hover:bg-accent md:grid-cols-[minmax(0,2fr)_minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 truncate font-semibold text-sm" title={item.title}>{item.title || t('records.untitled')}</span>
                </span>
                <span className="hidden min-w-0 truncate text-muted-foreground text-xs md:block">{t(`data.kind.${item.kind}`)} · {filesize(item.bytes, language)}</span>
                <span className="hidden truncate text-muted-foreground text-xs md:block" title={item.origin}>{item.origin || t(`data.kind.${item.kind}`)}</span>
                <time className="hidden truncate text-muted-foreground text-xs md:block" dateTime={new Date(item.ts).toISOString()}>{time.format(item.ts)}</time>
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
