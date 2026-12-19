'use client';

import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';

/** Placeholder rows while a family list or preview page loads. */
export function LoadingRows() {
  const t = useTranslations('parent-portal');
  return (
    <div
      aria-busy="true"
      aria-label={t('loading')}
      className="space-y-2"
      role="status"
    >
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-2/3" />
    </div>
  );
}
