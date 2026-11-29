'use client';

import { TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { WikiDiffView } from '@tuturuuu/ui/wiki/wiki-diff-view';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Shown when a save hits a newer revision. Nothing is lost: the reader can
 * compare, save their text on top of the newer revision, or drop it.
 */
export function WikiSaveConflict({
  latest,
  mine,
  busy,
  onKeepMine,
  onDiscard,
}: {
  latest: { body: string; revision: number; updatedBy: string | null };
  mine: string;
  busy: boolean;
  onKeepMine: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('wiki.conflict');
  const [comparing, setComparing] = useState(false);
  return (
    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
    <Alert className="space-y-3" variant="warning">
      <TriangleAlert aria-hidden />
      <AlertTitle>{t('title')}</AlertTitle>
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <AlertDescription className="space-y-3">
        <p>
          {latest.updatedBy
            ? t('description_by', {
                name: latest.updatedBy,
                revision: latest.revision,
              })
            : t('description', { revision: latest.revision })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => setComparing((value) => !value)}
            size="sm"
            variant="outline"
          >
            {comparing ? t('hide_compare') : t('compare')}
          </Button>
          <Button disabled={busy} onClick={onKeepMine} size="sm">
            {t('keep_mine')}
          </Button>
          <Button disabled={busy} onClick={onDiscard} size="sm" variant="ghost">
            {t('discard_mine')}
          </Button>
        </div>
        {comparing && (
          <WikiDiffView
            after={mine}
            before={latest.body}
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="bg-background"
          />
        )}
      </AlertDescription>
    </Alert>
  );
}
