'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { SearchX } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import type { WorkspaceItemAdapter, WorkspaceItemChoice } from './adapters';
import { workspaceItemFailure } from './use-workspace-items';
import { useMeetingTimeZone } from '../components/meeting-local-time';

/**
 * One app's shareable items: its fixed entries, then the search results,
 * one page at a time. Choosing a row hands it, with the meeting's workspace,
 * to `onPick`.
 */
export function WorkspaceItemList({
  adapter,
  meetingId,
  q,
  busy,
  onPick,
}: {
  adapter: WorkspaceItemAdapter;
  meetingId: string;
  q: string;
  busy: boolean;
  onPick: (choice: WorkspaceItemChoice, wsId: string) => void;
}) {
  const t = useTranslations('meet.call.workspace_items');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  const query = useInfiniteQuery({
    queryKey: ['meet-workspace-items', meetingId, adapter.app, q],
    initialPageParam: null as string | null,
    staleTime: 15_000,
    retry: false,
    queryFn: ({ pageParam, signal }) =>
      adapter.list({ meetingId, q, cursor: pageParam, signal }),
    getNextPageParam: (page) => page.nextCursor ?? null,
  });

  if (query.isPending)
    return (
      <div aria-busy className="flex flex-col gap-2" role="status">
        <span className="sr-only">{t('loading')}</span>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );

  if (query.isError) {
    const failure = workspaceItemFailure(query.error);
    return (
      <Empty
        compact
        announce
        title={t(`errors.${failure}`)}
        action={
          failure === 'unavailable' || failure === 'forbidden' ? undefined : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void query.refetch()}
            >
              {t('retry')}
            </Button>
          )
        }
      />
    );
  }

  const wsId = query.data.pages[0]?.wsId ?? '';
  const fixed = q.trim() ? [] : (adapter.fixed ?? []);
  const choices = query.data.pages.flatMap((page) => page.choices);
  if (!wsId || (fixed.length === 0 && choices.length === 0))
    return (
      <Empty
        compact
        announce
        icon={SearchX}
        title={q.trim() ? t('no_matches') : t('empty')}
      />
    );

  const rows = [
    ...fixed.map((entry) => {
      const title = t(`kinds.${entry.labelKey}`);
      const choice: WorkspaceItemChoice = {
        itemKind: entry.itemKind,
        row: { itemId: wsId, title },
      };
      return { key: `fixed:${entry.itemKind}`, title, secondary: '', choice };
    }),
    ...choices.map((choice) => ({
      key: `${choice.itemKind}:${choice.row.itemId}`,
      title: choice.row.title,
      secondary:
        choice.row.subtitle ??
        (choice.row.date
          ? format.dateTime(new Date(choice.row.date), {
              timeZone,
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          : t(`kinds.${choice.itemKind}`)),
      choice,
    })),
  ];

  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(row.choice, wsId)}
              className="flex w-full flex-col items-start rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <span className="w-full truncate font-medium text-sm">
                {row.title}
              </span>
              {row.secondary && (
                <span className="w-full truncate text-muted-foreground text-xs">
                  {row.secondary}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          size="sm"
          variant="ghost"
          className="self-center"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t('load_more')}
        </Button>
      )}
    </div>
  );
}
