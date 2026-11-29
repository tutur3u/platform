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
  const tConflict = useTranslations('office-workspace.conflict');
  return (
    <Alert variant="warning" className="mb-3">
      <TriangleAlert />
      <AlertTitle>{tConflict('title')}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-wrap items-center gap-3">
          <span>{tConflict('description')}</span>
          <Button asChild variant="outline" size="sm">
            <a href={latestHref} target="_blank" rel="noopener">
              {tConflict('open_latest')}
            </a>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** Content stored in a schema or version this editor cannot represent. */
export function OfficeUnsupportedContent() {
  const tUnsupported = useTranslations('office-workspace.unsupported');
  return (
    <Empty
      icon={FileWarning}
      title={tUnsupported('title')}
      description={tUnsupported('description')}
      headingLevel={2}
    />
  );
}
