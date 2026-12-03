'use client';

import { FileLock2, FileWarning, LogIn, WifiOff } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { EmptyCard } from '@tuturuuu/ui/custom/empty-card';
import { useTranslations } from 'next-intl';
import { docsErrorDetail } from '../_lib/error-reason';

const ICONS = {
  offline: WifiOff,
  sign_in: LogIn,
  forbidden: FileLock2,
  not_found: FileWarning,
  rate_limited: FileWarning,
  server: FileWarning,
  unknown: FileWarning,
} as const;

/** Names the real failure, offers a retry and keeps a reportable reference. */
export function DocsErrorState({
  error,
  retrying = false,
  onRetry,
}: {
  error: unknown;
  retrying?: boolean;
  onRetry?: () => void;
}) {
  const t = useTranslations('docs-app');
  const { reason, reference } = docsErrorDetail(error);
  return (
    <EmptyCard
      role="alert"
      icon={ICONS[reason]}
      title={t(`error.${reason}_title`)}
      description={t(`error.${reason}_description`)}
      action={
        <div className="flex flex-col items-center gap-3">
          {onRetry && (
            <Button variant="outline" disabled={retrying} onClick={onRetry}>
              {t('retry')}
            </Button>
          )}
          {reference && (
            <p className="font-mono text-muted-foreground text-xs">
              {reference}
            </p>
          )}
        </div>
      }
    />
  );
}
