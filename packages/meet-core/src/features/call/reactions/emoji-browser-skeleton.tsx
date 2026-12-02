import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';

/** The emoji browser's shape while its data loads, with a spoken label. */
export function EmojiBrowserSkeleton({
  srLabel,
  className,
}: {
  srLabel: string;
  className?: string;
}) {
  return (
    <LoadingRegion srLabel={srLabel} className={className}>
      <Skeleton aria-hidden className="mx-1 mt-1 h-8" />
      <div aria-hidden className="mt-2 grid grid-cols-8 gap-1 px-1">
        {Array.from({ length: 40 }, (_, index) => (
          <Skeleton key={index} className="size-8 rounded-md" />
        ))}
      </div>
    </LoadingRegion>
  );
}
