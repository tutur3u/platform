import { createGraphClient } from '@tuturuuu/microsoft';
import {
  convertMicrosoftEventToWorkspaceFormat,
  fetchMicrosoftEvents,
} from '@tuturuuu/microsoft/calendar';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { providerReadonlyProjection } from '@tuturuuu/utils/calendar-provider-readonly';
import {
  encryptEventForStorage,
  getWorkspaceKeyForWrite,
} from '@/lib/workspace-encryption';
import {
  credentialSyncErrorType,
  ensureHealthyCalendarCredential,
} from './credential-health';
import type { CalendarTokenOutcomeEntry } from './oauth-token-health';
import {
  checkProviderSyncBudget,
  MAX_SYNC_CONNECTIONS,
  providerSyncSignal,
  rotatingSyncBatch,
} from './provider-sync-budget';
import { createSyncGraphClient } from './provider-sync-network';
import { reconcileGraphConnectionSeries } from './recurrence/provider/inbound/graph-connection';
import type { CalendarSyncFailure } from './sync-diagnostics';
import {
  CalendarProviderSyncError,
  classifyCalendarSyncError,
} from './sync-errors';
import { sanitizeWorkspaceCalendarEventFields } from './sync-field-limits';
import type { CalendarAuthToken } from './token-refresh';

type CalendarConnectionRow = {
  id: string;
  calendar_id: string;
  calendar_name?: string;
  color?: string | null;
  workspace_calendar_id?: string | null;
  sync_delete_enabled?: boolean | null;
  sync_inbound_enabled?: boolean | null;
};
type ExistingExternalEventRow = {
  id: string;
  external_event_id: string | null;
};

export async function syncMicrosoftInbound(args: {
  sbAdmin: TypedSupabaseClient;
  wsId: string;
  rangeStart: string;
  rangeEnd: string;
  settingsAvailable: boolean;
  /** Limits the sync to the accounts this person connected. */
  onlyAccountsOf?: string;
}) {
  let tokenQuery = args.sbAdmin
    .from('calendar_auth_tokens')
    .select('*')
    .eq('ws_id', args.wsId)
    .eq('provider', 'microsoft')
    .eq('is_active', true);
  if (args.onlyAccountsOf) {
    tokenQuery = tokenQuery.eq('user_id', args.onlyAccountsOf);
  }
  const { data: tokenRows, error: tokenError } = await tokenQuery;

  if (tokenError) {
    throw tokenError;
  }

  const tokens = (tokenRows ?? []) as CalendarAuthToken[];
  let inserted = 0;
  let updated = 0;
  let deleted = 0;

  let processedAccounts = 0;
  let failedAccounts = 0;
  const failedCalendars: CalendarSyncFailure[] = [];
  let failureType: ReturnType<typeof classifyCalendarSyncError> | null = null;
  const tokenOutcomes: CalendarTokenOutcomeEntry[] = [];
  const batch = providerSyncSignal()
    ? rotatingSyncBatch(
        [...tokens].sort((a, b) => a.id.localeCompare(b.id)),
        MAX_SYNC_CONNECTIONS
      )
    : tokens;
  let remainingConnections = providerSyncSignal()
    ? MAX_SYNC_CONNECTIONS
    : Number.MAX_SAFE_INTEGER;
  let deferredConnections = 0;
  let deferredAccounts = tokens.length - batch.length;
  for (const [tokenIndex, token] of batch.entries()) {
    let pendingConnections = 0;
    let calendarFailure: { error: unknown } | undefined;
    try {
      checkProviderSyncBudget();
      const connectionQuery = args.sbAdmin.from('calendar_connections');
      const selectedConnections = args.settingsAvailable
        ? connectionQuery.select(
            'id,calendar_name,calendar_id,color,workspace_calendar_id,sync_delete_enabled,sync_inbound_enabled'
          )
        : connectionQuery.select(
            'id,calendar_name,calendar_id,color,workspace_calendar_id'
          );
      const { data: connections, error: connectionError } =
        await selectedConnections
          .eq('ws_id', args.wsId)
          .eq('auth_token_id', token.id)
          .eq('is_enabled', true);

      if (connectionError) {
        throw connectionError;
      }

      const allEnabledConnections = (
        (connections ?? []) as CalendarConnectionRow[]
      ).filter((connection) => connection.sync_inbound_enabled !== false);
      const enabledConnections = rotatingSyncBatch(
        allEnabledConnections.sort((a, b) => a.id.localeCompare(b.id)),
        remainingConnections
      );
      deferredConnections +=
        allEnabledConnections.length - enabledConnections.length;
      if (!enabledConnections.length) continue;
      remainingConnections -= enabledConnections.length;
      pendingConnections = enabledConnections.length;
      // Stop here when the workspace key cannot be used: nothing is fetched,
      // written or deleted for this account.
      await getWorkspaceKeyForWrite(args.wsId);
      const { result: refreshed, outcome } =
        await ensureHealthyCalendarCredential(args.sbAdmin, token);
      tokenOutcomes.push(outcome);
      if (refreshed.error) {
        throw new CalendarProviderSyncError(
          'Microsoft calendar credential refresh failed',
          credentialSyncErrorType(refreshed)
        );
      }
      const graphClient = providerSyncSignal()
        ? createSyncGraphClient(refreshed.accessToken)
        : createGraphClient(refreshed.accessToken);
      for (const connection of enabledConnections) {
        try {
          checkProviderSyncBudget();
          let events = await fetchMicrosoftEvents(
            graphClient,
            connection.calendar_id,
            args.rangeStart,
            args.rangeEnd
          );

          events = await reconcileGraphConnectionSeries({
            access: {
              supabase: args.sbAdmin,
              wsId: args.wsId,
              actorId: token.user_id,
              connectionId: connection.id,
              provider: 'microsoft',
              calendarId: connection.calendar_id,
              color: connection.color,
            },
            api: graphClient,
            from: args.rangeStart,
            to: args.rangeEnd,
            legacyEvents: events,
          });
          const eventIds = new Set(
            events
              .filter((event) => !event.isCancelled)
              .map((event) => event.id)
          );
          const rows = events
            .filter((event) => !event.isCancelled)
            .map((event) => {
              const converted = convertMicrosoftEventToWorkspaceFormat(
                event,
                args.wsId,
                connection.calendar_id,
                connection.color ?? undefined
              );

              return sanitizeWorkspaceCalendarEventFields({
                ws_id: args.wsId,
                title: converted.title,
                description: converted.description ?? '',
                start_at: converted.start_at,
                end_at: converted.end_at,
                color: converted.color,
                location: converted.location,
                provider: 'microsoft' as const,
                external_event_id: event.id,
                external_calendar_id: connection.calendar_id,
                source_calendar_id: connection.workspace_calendar_id ?? null,
                google_event_id: null,
                google_calendar_id: null,
                ...providerReadonlyProjection(event),
                ...(args.settingsAvailable
                  ? {
                      external_updated_at: event.lastModifiedDateTime ?? null,
                      last_synced_at: new Date().toISOString(),
                      sync_error: null,
                      sync_status: 'synced',
                    }
                  : {}),
              });
            });
          // Read the key again, so events follow a key that was added while
          // the calendar was being fetched.
          const workspaceKey = await getWorkspaceKeyForWrite(args.wsId);
          const payload = workspaceKey
            ? await Promise.all(
                rows.map((row) =>
                  encryptEventForStorage(args.wsId, row, workspaceKey)
                )
              )
            : rows.map((row) => ({ ...row, is_encrypted: false }));

          if (payload.length > 0) {
            const { data: upserted, error: upsertError } = await args.sbAdmin
              .from('workspace_calendar_events')
              .upsert(payload, {
                onConflict:
                  'ws_id,provider,external_calendar_id,external_event_id',
              })
              .select('id');

            if (upsertError) {
              throw upsertError;
            }

            updated += (upserted as Array<{ id: string }> | null)?.length ?? 0;
          }

          if (connection.sync_delete_enabled !== false) {
            const { data: existingRows, error: existingError } =
              await args.sbAdmin
                .from('workspace_calendar_events')
                .select('id, external_event_id')
                .eq('ws_id', args.wsId)
                .eq('provider', 'microsoft')
                .eq('external_calendar_id', connection.calendar_id)
                .gte('start_at', args.rangeStart)
                .lte('start_at', args.rangeEnd);

            if (existingError) {
              throw existingError;
            }

            const idsToDelete =
              ((existingRows ?? []) as ExistingExternalEventRow[])
                ?.filter(
                  (row) =>
                    row.external_event_id &&
                    !eventIds.has(row.external_event_id)
                )
                .map((row) => row.id) ?? [];

            if (idsToDelete.length > 0) {
              const { error: deleteError } = await args.sbAdmin
                .from('workspace_calendar_events')
                .delete()
                .in('id', idsToDelete);

              if (deleteError) {
                throw deleteError;
              }

              deleted += idsToDelete.length;
            }
          }

          inserted += payload.length;
          pendingConnections -= 1;
        } catch (error) {
          if (providerSyncSignal()?.aborted) throw error;
          pendingConnections -= 1;
          const code = classifyCalendarSyncError(error);
          failedCalendars.push({
            connectionId: connection.id,
            calendarName: connection.calendar_name ?? 'Microsoft calendar',
            code,
          });
          if (code === 'auth' || code === 'api_limit') throw error;
          calendarFailure ??= { error };
        }
      }
      if (calendarFailure) throw calendarFailure.error;
      processedAccounts += 1;
    } catch (error) {
      const budgetAborted = providerSyncSignal()?.aborted;
      if (budgetAborted) {
        deferredConnections += pendingConnections;
        deferredAccounts += batch.length - tokenIndex;
        if (!calendarFailure) break;
      }
      failedAccounts += 1;
      const code = classifyCalendarSyncError(
        budgetAborted && calendarFailure ? calendarFailure.error : error
      );
      if (!failureType || code === 'auth') failureType = code;
      console.warn('Microsoft calendar account sync failed', {
        wsId: args.wsId,
        authTokenId: token.id,
        code,
      });
      if (budgetAborted) break;
    }
  }

  return {
    inserted,
    updated,
    deleted,
    processedAccounts,
    failedAccounts,
    failureType,
    failedCalendars,
    deferredConnections,
    deferredAccounts,
    tokenOutcomes,
  };
}
