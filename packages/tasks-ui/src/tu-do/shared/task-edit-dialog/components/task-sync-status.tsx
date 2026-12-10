'use client';

import { RefreshCw, RotateCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useRealtimeVerificationAvailable } from '@tuturuuu/ui/custom/realtime-verification';
import type { CollaborationFailure } from '@tuturuuu/ui/hooks/supabase-provider';
import type { YjsConnectionState } from '@tuturuuu/ui/hooks/use-yjs-collaboration';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  formatJoinFailure,
  getRealtimeSyncStatus,
} from './realtime-sync-status';

/** The live-sync pill in the task dialog header, with a manual Retry. */
export function TaskSyncStatus({
  isPanel,
  synced,
  connected,
  connectionState,
  joinFailure,
  descriptionFallback,
  onRetryConnection,
  onReload,
}: {
  isPanel?: boolean;
  synced: boolean;
  connected: boolean;
  connectionState?: YjsConnectionState;
  joinFailure?: CollaborationFailure | null;
  descriptionFallback?: boolean;
  onRetryConnection?: (turnstileToken?: string) => void;
  /** Reloads the page through the dialog's description-persistence guard. */
  onReload: () => void;
}) {
  const t = useTranslations('ws-task-boards.dialog');
  const canVerify = useRealtimeVerificationAvailable();
  const syncStatus = getRealtimeSyncStatus({
    connected,
    synced,
    connectionState,
    descriptionFallback,
    canVerify,
    joinFailureKind: joinFailure?.kind,
  });
  const failure = connected ? null : formatJoinFailure(joinFailure);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            data-testid="task-sync-status"
            data-state={syncStatus.label}
            data-failure={joinFailure?.kind}
            className={cn(
              'flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition-colors',
              syncStatus.tone === 'ok'
                ? 'bg-dynamic-green/10 text-dynamic-green'
                : syncStatus.tone === 'error'
                  ? 'bg-dynamic-red/10 text-dynamic-red'
                  : 'bg-dynamic-yellow/10 text-dynamic-yellow'
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                syncStatus.tone === 'ok'
                  ? 'animate-pulse bg-dynamic-green'
                  : syncStatus.tone === 'error'
                    ? 'bg-dynamic-red'
                    : 'animate-pulse bg-dynamic-yellow'
              )}
            />
            <span
              className={cn(
                'font-medium',
                isPanel && '@md/task-panel-header:inline hidden'
              )}
            >
              {t(syncStatus.label)}
            </span>
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          <div className="space-y-1.5">
            <p className="font-medium">{t(syncStatus.detail)}</p>
            <div className="space-y-1 text-xs">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-dynamic-green' : 'bg-dynamic-red'}`}
                />
                <span>{connected ? t('connected') : t('disconnected')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${synced ? 'bg-dynamic-green' : 'bg-dynamic-yellow'}`}
                />
                <span>{synced ? t('synced') : t('syncing')}</span>
              </div>
            </div>
            {syncStatus.hint && (
              <p className="text-muted-foreground text-xs">
                {t(syncStatus.hint)}
              </p>
            )}
            {failure && (
              <p
                data-testid="task-sync-failure"
                className="font-mono text-2xs text-muted-foreground"
              >
                {failure}
              </p>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
      {syncStatus.canRetry && onRetryConnection && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onRetryConnection()}
        >
          <RefreshCw />
          {t('retry')}
        </Button>
      )}
      {syncStatus.canReload && (
        <Button type="button" variant="ghost" size="xs" onClick={onReload}>
          <RotateCw />
          {t('reload_page')}
        </Button>
      )}
    </>
  );
}
