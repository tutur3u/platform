import type { CollaborationFailure } from '@tuturuuu/ui/hooks/supabase-provider';
import type { YjsConnectionState } from '@tuturuuu/ui/hooks/use-yjs-collaboration';

/**
 * A short, untranslated diagnostic for the latest join failure, e.g.
 * `challenge · 403 · ABUSE_CHALLENGE_REQUIRED`, for screenshots and support.
 */
export function formatJoinFailure(failure?: CollaborationFailure | null) {
  if (!failure) return null;
  return [failure.kind, failure.status, failure.code]
    .filter((part) => part !== undefined)
    .join(' · ');
}

/** Keys under `ws-task-boards.dialog`. */
export type RealtimeSyncStatusKey =
  | 'synced'
  | 'syncing'
  | 'reconnecting'
  | 'sync_offline'
  | 'sync_blocked'
  | 'sync_stopped'
  | 'sync_direct';

export type RealtimeSyncDetailKey =
  | 'all_changes_synced'
  | 'syncing_in_progress'
  | 'connection_lost'
  | 'sync_offline_description'
  | 'sync_blocked_description'
  | 'sync_stopped_description'
  | 'sync_verification_unavailable'
  | 'sync_verification_unconfirmed'
  | 'sync_direct_description';

export interface RealtimeSyncStatus {
  tone: 'ok' | 'pending' | 'error';
  label: RealtimeSyncStatusKey;
  detail: RealtimeSyncDetailKey;
  /** Shown under the detail: the automatic-retry note, or none. */
  hint: 'reconnect_automatic' | 'sync_offline_hint' | null;
  /**
   * Offer a plain Retry. Never while `blocked`: a join without a solved check
   * is refused again, so the description area hosts the check instead.
   */
  canRetry: boolean;
  /** Offer a page reload: the check is required but cannot render here. */
  canReload: boolean;
}

/**
 * One mapping for every live-sync indicator in the task dialog, so a join
 * refused by the verification step reads as "paused" and a refused or
 * exhausted join as "stopped" with a Retry, never as an endless
 * "Reconnecting…".
 */
export function getRealtimeSyncStatus({
  connected,
  synced,
  connectionState,
  descriptionFallback = false,
  canVerify = true,
  joinFailureKind,
}: {
  connected: boolean;
  synced: boolean;
  connectionState?: YjsConnectionState;
  /** The description is on board data (edited while sync was down). */
  descriptionFallback?: boolean;
  /** This app can render the verification check (Turnstile is configured). */
  canVerify?: boolean;
  /** The latest failure's kind; `challenge_unresolved` needs a reload. */
  joinFailureKind?: CollaborationFailure['kind'];
}): RealtimeSyncStatus {
  if (connected && descriptionFallback)
    return {
      tone: 'pending',
      label: 'sync_direct',
      detail: 'sync_direct_description',
      hint: null,
      canRetry: false,
      canReload: false,
    };
  if (connected && synced)
    return {
      tone: 'ok',
      label: 'synced',
      detail: 'all_changes_synced',
      hint: null,
      canRetry: false,
      canReload: false,
    };
  if (connected)
    return {
      tone: 'pending',
      label: 'syncing',
      detail: 'syncing_in_progress',
      hint: null,
      canRetry: false,
      canReload: false,
    };
  if (connectionState === 'blocked' && !canVerify)
    return {
      tone: 'error',
      label: 'sync_stopped',
      detail: 'sync_verification_unavailable',
      hint: null,
      canRetry: false,
      canReload: true,
    };
  if (connectionState === 'blocked')
    return {
      tone: 'error',
      label: 'sync_blocked',
      detail: 'sync_blocked_description',
      hint: null,
      canRetry: false,
      canReload: false,
    };
  if (
    connectionState === 'stopped' &&
    joinFailureKind === 'challenge_unresolved'
  )
    return {
      tone: 'error',
      label: 'sync_stopped',
      detail: 'sync_verification_unconfirmed',
      hint: null,
      canRetry: false,
      canReload: true,
    };
  if (connectionState === 'stopped')
    return {
      tone: 'error',
      label: 'sync_stopped',
      detail: 'sync_stopped_description',
      hint: null,
      canRetry: true,
      canReload: false,
    };
  if (connectionState === 'offline')
    return {
      tone: 'error',
      label: 'sync_offline',
      detail: 'sync_offline_description',
      hint: 'sync_offline_hint',
      canRetry: true,
      canReload: false,
    };
  return {
    tone: 'error',
    label: 'reconnecting',
    detail: 'connection_lost',
    hint: 'reconnect_automatic',
    canRetry: false,
    canReload: false,
  };
}
