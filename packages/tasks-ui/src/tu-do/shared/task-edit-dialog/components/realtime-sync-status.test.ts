import { describe, expect, it } from 'vitest';
import {
  formatJoinFailure,
  getRealtimeSyncStatus,
} from './realtime-sync-status';

describe('task dialog live-sync status', () => {
  it('shows a paused state without a tokenless Retry when the join needs verification', () => {
    expect(
      getRealtimeSyncStatus({
        connected: false,
        synced: false,
        connectionState: 'blocked',
      })
    ).toEqual({
      tone: 'error',
      label: 'sync_blocked',
      detail: 'sync_blocked_description',
      hint: null,
      canRetry: false,
      canReload: false,
    });
  });
  it('reads as stopped with Reload when the check cannot render', () => {
    expect(
      getRealtimeSyncStatus({
        connected: false,
        synced: false,
        connectionState: 'blocked',
        canVerify: false,
      })
    ).toMatchObject({
      label: 'sync_stopped',
      detail: 'sync_verification_unavailable',
      canRetry: false,
      canReload: true,
    });
  });
  it('shows a stopped state with Retry once automatic retries end', () => {
    expect(
      getRealtimeSyncStatus({
        connected: false,
        synced: false,
        connectionState: 'stopped',
      })
    ).toMatchObject({
      tone: 'error',
      label: 'sync_stopped',
      detail: 'sync_stopped_description',
      canRetry: true,
    });
  });
  it('keeps offline distinct from blocked and offers Retry', () => {
    const status = getRealtimeSyncStatus({
      connected: false,
      synced: false,
      connectionState: 'offline',
    });
    expect(status.label).toBe('sync_offline');
    expect(status.hint).toBe('sync_offline_hint');
    expect(status.canRetry).toBe(true);
  });
  it('keeps the automatic reconnecting copy only while retries run', () => {
    for (const connectionState of [
      'reconnecting',
      'connecting',
      undefined,
    ] as const) {
      const status = getRealtimeSyncStatus({
        connected: false,
        synced: false,
        connectionState,
      });
      expect(status.label).toBe('reconnecting');
      expect(status.hint).toBe('reconnect_automatic');
      expect(status.canRetry).toBe(false);
    }
  });
  it('reports synced and syncing while connected', () => {
    expect(
      getRealtimeSyncStatus({
        connected: true,
        synced: true,
        connectionState: 'connected',
      }).label
    ).toBe('synced');
    expect(
      getRealtimeSyncStatus({
        connected: true,
        synced: false,
        connectionState: 'connected',
      }).label
    ).toBe('syncing');
  });
  it('formats the typed join failure for diagnostics', () => {
    expect(
      formatJoinFailure({
        kind: 'challenge',
        status: 403,
        code: 'ABUSE_CHALLENGE_REQUIRED',
        message: 'x',
      })
    ).toBe('challenge · 403 · ABUSE_CHALLENGE_REQUIRED');
    expect(formatJoinFailure({ kind: 'socket_timeout', message: 'x' })).toBe(
      'socket_timeout'
    );
    expect(formatJoinFailure(null)).toBeNull();
  });
});
