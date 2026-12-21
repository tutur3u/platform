'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { PendingTargetReconciliation } from './site-page-editor-ledger';

export function SitePageReconcileBanner({
  disabled,
  reconciliationNeeded,
  pending,
  hasDisplacedDraft,
  onReload,
  onConfirm,
  onDiscardDisplacedDraft,
}: {
  disabled: boolean;
  reconciliationNeeded: boolean;
  pending: PendingTargetReconciliation | null;
  hasDisplacedDraft: boolean;
  onReload: () => void;
  onConfirm: () => void;
  onDiscardDisplacedDraft: () => void;
}) {
  const t = useTranslations('wiki.site');
  let message = t('target_conflict_notice');
  if (pending) {
    if (!pending.editsBody) {
      message = t('reconcile_structured_ready');
    } else if (pending.markdownBlockCount > 1) {
      message = t('reconcile_ambiguous_blocks', {
        count: pending.markdownBlockCount,
      });
    } else {
      message = t('reconcile_target_ready');
    }
  }

  return (
    <>
      {reconciliationNeeded && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
          role="status"
        >
          <span>{message}</span>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={disabled}
              onClick={onReload}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('reload_latest_target')}
            </Button>
            {pending && (
              <Button
                disabled={disabled}
                onClick={onConfirm}
                size="sm"
                type="button"
              >
                {t('confirm_latest_target')}
              </Button>
            )}
          </div>
        </div>
      )}
      {hasDisplacedDraft && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
          role="status"
        >
          <span>{t('displaced_draft_notice')}</span>
          <Button
            disabled={disabled}
            onClick={onDiscardDisplacedDraft}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('discard_displaced_draft')}
          </Button>
        </div>
      )}
    </>
  );
}
