'use client';

import { FileWarning, TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';

/**
 * Shown after the server rejects a save because the item changed elsewhere.
 * The draft stays in this tab; the latest version opens in a new one.
 */
export function OfficeConflictNotice({ latestHref }: { latestHref: string }) {
  const t = useTranslations('office-workspace.conflict');
  return (
    <Alert variant="warning" className="mb-3">
      <TriangleAlert />
      <AlertTitle>{t('title')}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-wrap items-center gap-3">
          <span>{t('description')}</span>
          <Button asChild variant="outline" size="sm">
            <a href={latestHref} target="_blank" rel="noopener">
              {t('open_latest')}
            </a>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** Content stored in a schema or version this editor cannot represent. */
export function OfficeUnsupportedContent() {
  const t = useTranslations('office-workspace.unsupported');
  return (
    <Empty
      icon={FileWarning}
      title={t('title')}
      description={t('description')}
      headingLevel={2}
    />
  );
}
