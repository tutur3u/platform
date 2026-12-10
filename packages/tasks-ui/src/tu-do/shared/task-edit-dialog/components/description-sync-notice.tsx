'use client';

import { Loader2, RefreshCw, RotateCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  RealtimeVerificationChallenge,
  useRealtimeVerificationAvailable,
} from '@tuturuuu/ui/custom/realtime-verification';
import type { CollaborationFailure } from '@tuturuuu/ui/hooks/supabase-provider';
import type { YjsConnectionState } from '@tuturuuu/ui/hooks/use-yjs-collaboration';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

type Notice =
  | { kind: 'hidden' }
  | { kind: 'challenge' }
  | {
      kind: 'reload';
      message:
        | 'sync_verification_unavailable'
        | 'sync_verification_unconfirmed';
    }
  | {
      kind: 'retry';
      message: 'sync_stopped_description' | 'sync_offline_description';
    }
  | {
      kind: 'progress';
      message:
        | 'connection_lost'
        | 'syncing_collaboration_state'
        | 'reconnecting';
    };

/**
 * Which live-sync notice the description shows. `blocked` and `stopped` need
 * the user, so they show even after the description falls back to board
 * data; the other states only matter while the editor waits for live sync.
 * A challenge the probe could not settle stops with Reload, not Retry.
 */
export function getDescriptionSyncNotice({
  allowYjsSync,
  isYjsSyncing,
  isYjsConnected,
  isYjsHydrationFailed,
  connectionState,
  canRetry,
  canVerify,
  joinFailureKind,
}: {
  allowYjsSync: boolean;
  isYjsSyncing: boolean;
  isYjsConnected: boolean;
  isYjsHydrationFailed: boolean;
  connectionState?: YjsConnectionState;
  canRetry: boolean;
  /** The check can render and has not failed to load. */
  canVerify: boolean;
  joinFailureKind?: CollaborationFailure['kind'];
}): Notice {
  if (canRetry && connectionState === 'blocked')
    return canVerify
      ? { kind: 'challenge' }
      : { kind: 'reload', message: 'sync_verification_unavailable' };
  if (
    canRetry &&
    connectionState === 'stopped' &&
    joinFailureKind === 'challenge_unresolved'
  )
    return { kind: 'reload', message: 'sync_verification_unconfirmed' };
  if (canRetry && connectionState === 'stopped')
    return { kind: 'retry', message: 'sync_stopped_description' };
  if (!isYjsSyncing && !(allowYjsSync && !isYjsConnected))
    return { kind: 'hidden' };
  if (isYjsHydrationFailed)
    return { kind: 'progress', message: 'connection_lost' };
  if (isYjsSyncing)
    return { kind: 'progress', message: 'syncing_collaboration_state' };
  if (canRetry && connectionState === 'offline')
    return { kind: 'retry', message: 'sync_offline_description' };
  return { kind: 'progress', message: 'reconnecting' };
}

export function DescriptionSyncNotice({
  connectionState,
  joinFailure,
  onRetry,
  onReload,
  ...state
}: {
  allowYjsSync: boolean;
  isYjsSyncing: boolean;
  isYjsConnected: boolean;
  isYjsHydrationFailed: boolean;
  connectionState?: YjsConnectionState;
  joinFailure?: CollaborationFailure | null;
  onRetry?: (turnstileToken?: string) => void;
  /** Reloads the page through the dialog's description-persistence guard. */
  onReload: () => void;
}) {
  const t = useTranslations('ws-task-boards.dialog');
  const canVerify = useRealtimeVerificationAvailable();
  const notice = getDescriptionSyncNotice({
    ...state,
    connectionState,
    canRetry: !!onRetry,
    canVerify,
    joinFailureKind: joinFailure?.kind,
  });
  if (notice.kind === 'hidden') return null;
  const interactive = notice.kind !== 'progress';
  return (
    <div
      data-testid="task-description-sync-status"
      data-state={interactive ? connectionState : undefined}
      data-failure={joinFailure?.kind}
      role={interactive ? 'status' : undefined}
      className={cn(
        'absolute top-4 right-4 flex max-w-sm flex-wrap items-center gap-2 rounded-lg border bg-background/95 px-3 py-2 shadow-lg backdrop-blur-sm md:right-8',
        interactive ? 'pointer-events-auto' : 'pointer-events-none'
      )}
    >
      {notice.kind === 'progress' && notice.message !== 'connection_lost' && (
        <Loader2 className="h-4 w-4 animate-spin text-dynamic-yellow" />
      )}
      <p className="text-muted-foreground text-xs">
        {t(
          notice.kind === 'challenge'
            ? 'sync_blocked_description'
            : notice.message
        )}
      </p>
      {notice.kind === 'retry' && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => onRetry?.()}
        >
          <RefreshCw />
          {t('retry')}
        </Button>
      )}
      {notice.kind === 'reload' && (
        <Button type="button" variant="outline" size="xs" onClick={onReload}>
          <RotateCw />
          {t('reload_page')}
        </Button>
      )}
      {notice.kind === 'challenge' && (
        // The only way out of `blocked`: a solved check re-joins with its
        // token. A plain Retry would be refused again.
        <div className="basis-full">
          <RealtimeVerificationChallenge
            onToken={(token) => onRetry?.(token)}
          />
        </div>
      )}
    </div>
  );
}
