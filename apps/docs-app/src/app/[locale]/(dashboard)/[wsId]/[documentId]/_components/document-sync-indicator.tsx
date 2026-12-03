'use client';

import { AlertCircle, CircleCheck, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

export interface SyncStatus {
  type: 'saving' | 'saved' | 'error';
  message: string;
  timestamp: number;
  retryable?: boolean;
}

/**
 * Autosave state next to the document name. A failure stays visible with its
 * reason and a Retry button, so it is reachable without hovering.
 */
export function DocumentSyncIndicator({
  status,
  onRetry,
}: {
  status: SyncStatus;
  onRetry: () => void;
}) {
  const t = useTranslations();

  if (status.type === 'error')
    return (
      <div
        role="alert"
        className="flex min-w-0 items-center gap-1 rounded-full bg-destructive/10 py-0.5 pr-0.5 pl-2 text-destructive text-xs"
      >
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate" title={status.message}>
          {status.message}
        </span>
        {status.retryable !== false && (
          <Button variant="ghost" size="compact" onClick={onRetry}>
            {t('docs-app.retry')}
          </Button>
        )}
      </div>
    );

  const saving = status.type === 'saving';
  const label = saving
    ? t('docs-app.saving')
    : t('docs-app.saved_at', {
        time: new Date(status.timestamp).toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
  const Icon = saving ? Loader2 : CircleCheck;

  return (
    <span
      role="status"
      // On phones a steady "saved" leaves its room to the title; saving and
      // failures stay visible, and the status is still announced.
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs',
        !saving && 'max-sm:sr-only'
      )}
    >
      <Icon
        className={saving ? 'size-3 motion-safe:animate-spin' : 'size-3'}
        aria-hidden="true"
      />
      <span className="sr-only sm:not-sr-only">{label}</span>
    </span>
  );
}
