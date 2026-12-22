import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';

/** Placeholder lines on screen; the words are for screen readers only. */
export function Loading({ srLabel, className, live = true }: {
  srLabel?: string; className?: string;
  /** Off inside an element that already announces its own changes. */
  live?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div role={live ? 'status' : undefined} className={cn('space-y-2', className)}>
      <span className="sr-only">{srLabel ?? t('app.loading')}</span>
      <Skeleton aria-hidden="true" className="h-4 w-3/4" />
      <Skeleton aria-hidden="true" className="h-4 w-1/2" />
    </div>
  );
}

/** One placeholder word inside a button or a line of text. */
export function LoadingWord({ srLabel }: { srLabel?: string }) {
  const { t } = useI18n();
  return (
    <>
      <span className="sr-only">{srLabel ?? t('app.loading')}</span>
      <span aria-hidden="true" data-slot="skeleton" className="inline-block h-4 w-20 animate-pulse rounded-md bg-primary/10 align-middle" />
    </>
  );
}
