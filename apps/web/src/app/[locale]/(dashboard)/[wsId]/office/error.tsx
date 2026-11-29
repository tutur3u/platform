'use client';

import { RotateCcw, TriangleAlert } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';

/**
 * Failure while loading an Office list, editor or presenter. Hidden or
 * missing items render 404 instead, so this covers outages and unexpected
 * responses; retrying re-renders the segment.
 */
export default function OfficeError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('office-workspace.states');
  return (
    <Empty
      icon={TriangleAlert}
      title={t('error_title')}
      description={t('error_description')}
      headingLevel={2}
      announce
      action={
        <Button type="button" variant="outline" onClick={reset}>
          <RotateCcw aria-hidden />
          {t('retry')}
        </Button>
      }
    />
  );
}
