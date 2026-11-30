'use client';

import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ActivityStateView } from '../../stage-layout/activity-shell';
import type { UpskiiListState } from './upskii-list-state';

type Ready = Extract<UpskiiListState, { kind: 'ready' }>;

/** Card-shaped placeholders for the class grid. */
export function UpskiiCardsSkeleton({ list }: { list: boolean }) {
  const t = useTranslations('meet.call.upskii');
  return (
    <LoadingRegion srLabel={t('loading')}>
      <div
        className={cn(
          'grid gap-3',
          list
            ? 'grid-cols-1 @3xl:grid-cols-2'
            : 'grid-cols-1 @2xs:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4'
        )}
      >
        {Array.from({ length: 6 }, (_, index) =>
          list ? (
            <div key={index} className="flex items-center gap-3 px-2 py-2">
              <Skeleton radius="lg" className="size-11" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ) : (
            <div key={index} className="overflow-hidden rounded-xl border">
              {/* oxlint-disable-next-line shadcn/no-restyle -- media placeholder fills the clipped card edge to edge, matching the loaded cover */}
              <Skeleton className="aspect-video w-full rounded-none" />
              <div className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          )
        )}
      </div>
    </LoadingRegion>
  );
}

/** Row-shaped placeholders for a class's lessons or assessments. */
export function UpskiiRowsSkeleton() {
  const t = useTranslations('meet.call.upskii');
  return (
    <LoadingRegion srLabel={t('loading')}>
      <div className="flex flex-col gap-1">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-center gap-3 px-2 py-2">
            <Skeleton radius="lg" className="aspect-4/3 w-14" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-1/4" />
            </div>
            {/* oxlint-disable-next-line shadcn/no-restyle -- stands in for the pill-shaped row action */}
            <Skeleton className="h-8 w-20 rounded-full" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/**
 * One Upskii list with its loading, refusal, empty and error states.
 * Refusals the account can fix are named apart from failures a retry might
 * fix; a ready list renders through `children` with its Load more below.
 */
export function UpskiiContentList({
  state,
  emptyTitle,
  skeleton,
  onRetry,
  onLoadMore,
  children,
}: {
  state: UpskiiListState;
  emptyTitle: string;
  skeleton: ReactNode;
  onRetry: () => void;
  onLoadMore: () => void;
  children: (ready: Ready) => ReactNode;
}) {
  const t = useTranslations('meet.call.upskii');
  switch (state.kind) {
    case 'loading':
      return skeleton;
    case 'unlinked':
      return (
        <ActivityStateView
          state={{
            kind: 'empty',
            title: t('unlinked_title'),
            description: t('unlinked_description'),
          }}
        />
      );
    case 'early_access':
      return (
        <ActivityStateView
          state={{ kind: 'empty', title: t('early_access_title') }}
        />
      );
    case 'scope':
      return (
        <ActivityStateView
          state={{
            kind: 'empty',
            title: t('scope_title'),
            description: t('unlinked_description'),
          }}
        />
      );
    case 'error':
      return (
        <ActivityStateView
          state={{
            kind: 'error',
            title: t('error_title'),
            onRetry,
            retrying: state.retrying,
          }}
        />
      );
    case 'empty':
      return <ActivityStateView state={{ kind: 'empty', title: emptyTitle }} />;
    case 'ready':
      return (
        <div className="flex flex-col gap-3">
          {children(state)}
          {state.hasMore && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              shape="pill"
              className="self-center"
              onClick={onLoadMore}
              disabled={state.loadingMore}
              aria-busy={state.loadingMore || undefined}
            >
              {t('load_more')}
            </Button>
          )}
        </div>
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
