'use client';

import { AlertCircle, RotateCcw, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';

/**
 * Inline, retryable notice for a failed Mira reply. It stays above the
 * composer until the viewer retries, dismisses it or sends another message.
 * Retry regenerates from the last user message, so the prompt is not added
 * to the thread a second time.
 */
export function MiraChatStreamError({
  onDismiss,
  onRetry,
  subscription = false,
}: {
  onDismiss: () => void;
  onRetry?: () => void;
  /** ChatGPT plan requests report their own provider-specific failure. */
  subscription?: boolean;
}) {
  const t = useTranslations('dashboard.mira_chat');
  const message = subscription ? t('chatgpt.request_error') : t('reply_failed');
  return (
    <div
      role="alert"
      data-mira-stream-error=""
      className="flex min-w-0 items-center gap-2 rounded-xl border border-destructive/50 bg-destructive/10 py-1 pr-1 pl-3 text-foreground text-sm dark:border-destructive"
    >
      <AlertCircle aria-hidden className="size-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{message}</p>
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 shrink-0 gap-1.5 sm:min-h-8"
          onClick={onRetry}
        >
          <RotateCcw aria-hidden className="size-3.5" />
          {t('retry')}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 shrink-0 text-muted-foreground sm:size-8"
        aria-label={t('dismiss')}
        onClick={onDismiss}
      >
        <X aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
