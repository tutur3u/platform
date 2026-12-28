import { Disclosure, DisclosureTitle } from './disclosure';
import { DateText } from './date-text';
import { Loading } from './loading';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import type { UsageDimension, UsageEvent } from '../../usage/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { downloadRows } from '../lib/csv-download';
import { spentText, usd } from '../model-catalog-api';
import { ExportMenu } from './setting-parts';
import { VisualJson } from './visual-json';

export interface UsageEventFilter { start: number; end: number; label?: string; dimension?: UsageDimension; name?: string }

export function UsageEvents({ filter, close, exportJson }: {
  filter?: UsageEventFilter; close: () => void; exportJson: (value: unknown) => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const results = useInfiniteQuery({
    queryKey: ['usage', 'events', filter], enabled: Boolean(filter),
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ start: String(filter?.start), end: String(filter?.end) });
      if (filter?.dimension && filter.name) {
        params.set('dimension', filter.dimension);
        params.set('name', filter.name);
      }
      if (pageParam) params.set('before', String(pageParam));
      return api<{ events: UsageEvent[]; next: number | null }>(`/api/usage/events?${params}`);
    },
    getNextPageParam: (page) => page.next,
  });
  const events = results.data?.pages.flatMap((page) => page.events) ?? [];
  const number = new Intl.NumberFormat(language);
  return (
    <Dialog open={Boolean(filter)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[87dvh] flex-col sm:max-w-4xl">
        <DialogTitle>{t('insights.usageEvents')}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{filter?.label ?? t('insights.selectedRange')}</DialogDescription>
        <div className="min-h-0 space-y-2 overflow-auto">
          {results.isPending && <Loading />}
          {results.error && <p role="alert" className="text-destructive">{errorMessage(results.error)}</p>}
          {results.isSuccess && !events.length && <p className="text-muted-foreground text-sm">{t('insights.noEvents')}</p>}
          <ul className="divide-y rounded-lg border">
            {events.map((event) => (
              <li key={event.id} className="space-y-1 p-2">
                <Disclosure>
                  <DisclosureTitle className="cursor-pointer">
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 align-middle text-sm">
                      <DateText className="text-muted-foreground text-xs tabular-nums" value={event.ts} clock="seconds" />
                      <span className="font-medium">{event.model}</span>
                      <span className="text-muted-foreground text-xs">{event.provider} · {t(`insights.operation.${event.operation}`)}</span>
                      <span className="text-muted-foreground text-xs">{t('usage.tokens', { n: event.totalTokens == null ? '—' : number.format(event.totalTokens) })}</span>
                      <span className="text-xs tabular-nums">{event.costUsd == null ? t('usage.unknownCost') : spentText(t, usd(event.costUsd, language), event)}</span>
                      {event.errorCode && <span className="flex items-center gap-1 text-destructive text-xs"><TriangleAlert aria-hidden="true" className="size-3.5" />{event.errorCode}</span>}
                    </span>
                  </DisclosureTitle>
                  <div className="mt-2 space-y-2">
                    <VisualJson value={event} />
                    {event.datasetId && <Button asChild variant="outline" size="sm">
                      <Link to="/c/$collectionId" params={{ collectionId: event.datasetId }}>{t('insights.datasets')}<ArrowUpRight aria-hidden="true" /></Link>
                    </Button>}
                    {event.threadId && <Button asChild variant="outline" size="sm">
                      <Link to="/chat" search={{ thread: event.threadId }}>{t('chat.title')}<ArrowUpRight aria-hidden="true" /></Link>
                    </Button>}
                  </div>
                </Disclosure>
              </li>
            ))}
          </ul>
          {results.hasNextPage && <Button size="sm" variant="outline" disabled={results.isFetchingNextPage}
            onClick={() => void results.fetchNextPage()}>{t('records.more')}</Button>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('app.close')}</Button>
          <ExportMenu items={[
            { label: 'JSON', disabled: !events.length, run: () => { close(); exportJson(events); } },
            { label: 'CSV', disabled: !events.length, run: () => downloadRows('lumen-usage-events.csv', events.map((event) => ({ ...event, atLeast: event.atLeast ?? null }))) },
          ]} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
