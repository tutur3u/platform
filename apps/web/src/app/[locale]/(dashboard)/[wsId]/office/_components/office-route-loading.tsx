import {
  LoadingRegion,
  Skeleton,
  SkeletonLine,
  SkeletonList,
} from '@tuturuuu/ui/skeleton';
import { getTranslations } from 'next-intl/server';

/** Placeholder for an Office item list: title, action and rows. */
export async function OfficeListLoading() {
  const t = await getTranslations('office-workspace.states');
  return (
    <LoadingRegion srLabel={t('loading')}>
      <div className="flex flex-col gap-4">
        <div aria-hidden className="flex items-center justify-between gap-3">
          <SkeletonLine size="xl" barClassName="w-32" />
          <Skeleton className="h-9 w-28" />
        </div>
        <div className="rounded-lg border p-4">
          <SkeletonList
            rows={6}
            withAvatar={false}
            withSubtitle={false}
            withTrailing
          />
        </div>
      </div>
    </LoadingRegion>
  );
}

/** Placeholder for an editor or presenter: title bar and a work surface. */
export async function OfficeItemLoading({
  variant,
}: {
  readonly variant: 'editor' | 'presenter';
}) {
  const t = await getTranslations('office-workspace.states');
  return (
    <LoadingRegion srLabel={t('loading')}>
      <div className="flex min-h-[calc(100dvh-8rem)] flex-col gap-3">
        <div aria-hidden className="flex items-center justify-between gap-3">
          <SkeletonLine size="lg" barClassName="w-48" />
          {variant === 'editor' ? <Skeleton className="h-8 w-24" /> : null}
        </div>
        {variant === 'presenter' ? (
          <div
            aria-hidden
            className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
          >
            <Skeleton className="aspect-video w-full" />
            <div className="flex flex-col gap-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="aspect-video w-full" />
              <Skeleton className="min-h-40 w-full flex-1" />
            </div>
          </div>
        ) : (
          <Skeleton aria-hidden className="min-h-96 w-full flex-1" />
        )}
      </div>
    </LoadingRegion>
  );
}
