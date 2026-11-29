'use client';

import { AlertCircle, CircleCheck, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

export interface SyncStatus {
  type: 'saving' | 'saved' | 'error';
  message: string;
  timestamp: number;
  retryable?: boolean;
}

/** Autosave state next to the document name, with a retry on failure. */
export function DocumentSyncIndicator({
  status,
  onRetry,
}: {
  status: SyncStatus;
  onRetry: () => void;
}) {
  const t = useTranslations();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors',
            'cursor-default select-none hover:bg-muted/50',
            status.type === 'saving' && 'bg-muted/30 text-muted-foreground',
            status.type === 'saved' && 'text-dynamic-green',
            status.type === 'error' &&
              'text-destructive hover:bg-destructive/10'
          )}
        >
          {status.type === 'saving' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          {status.type === 'saved' && <CircleCheck className="h-3.5 w-3.5" />}
          {status.type === 'error' && <AlertCircle className="h-3.5 w-3.5" />}
        </div>
      </TooltipTrigger>
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <TooltipContent side="bottom" sideOffset={4} className="text-xs">
        {status.type === 'error' ? (
          <div className="flex flex-col gap-1">
            <span>{status.message}</span>
            {status.retryable !== false && (
              <Button
                variant="ghost"
                size="sm"
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="h-7 text-xs"
                onClick={onRetry}
              >
                {t('common.retry_save')}
              </Button>
            )}
          </div>
        ) : (
          t('common.last_saved', {
            time: new Date(status.timestamp).toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
            }),
          })
        )}
      </TooltipContent>
    </Tooltip>
  );
}
