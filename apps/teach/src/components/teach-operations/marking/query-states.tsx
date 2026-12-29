'use client';

import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';

export function MarkingSkeleton() {
  const common = useTranslations('common');
  return (
    <div aria-label={common('loading')} className="space-y-3" role="status">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function MarkingError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('teachMarking');
  const common = useTranslations('common');
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
      <p className="text-muted-foreground text-sm" role="alert">
        {t('load_error')}
      </p>
      <Button onClick={onRetry} variant="outline">
        {common('retry')}
      </Button>
    </div>
  );
}
