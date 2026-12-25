'use client';

import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';

/** Placeholder rows while part of the parent portal loads. */
export function LoadingRows({ srLabel }: { srLabel?: string }) {
  const t = useTranslations('parent-portal');
  return (
    <div
      aria-busy="true"
      aria-label={srLabel ?? t('loading')}
      className="space-y-2"
      role="status"
    >
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-2/3" />
    </div>
  );
}
