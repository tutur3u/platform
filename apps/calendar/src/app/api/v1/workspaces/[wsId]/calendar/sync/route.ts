import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { DefaultCalendarEventColorSchema } from '@/lib/calendar/event-color';
import {
  EVENT_TEXT_UNAVAILABLE_MESSAGE,
  isEventTextUnavailable,
} from '@/lib/calendar/event-text';
import { syncGoogleInbound } from '@/lib/calendar/google-inbound-sync';
import {
  assertLegacyCalendarWriteAllowed,
  LegacyCalendarWriteError,
} from '@/lib/calendar/legacy-provider-generation-guard';
import { syncMicrosoftInbound } from '@/lib/calendar/microsoft-inbound-sync';
import {
  checkProviderSyncBudget,
  createSyncAdminClient,
  createSyncCompletionClient,
  providerSyncSignal,
} from '@/lib/calendar/provider-sync-budget';
import { createProviderEvent } from '@/lib/calendar/provider-writes';
import {
  type CalendarSyncFailure,
  sanitizeSyncErrorMessage,
  serializeSyncFailures,
} from '@/lib/calendar/sync-diagnostics';
import { classifyCalendarSyncError } from '@/lib/calendar/sync-errors';
import {
  getCalendarSyncPreferences,
  resolveOutboundSyncSource,
} from '@/lib/calendar/sync-preferences';
import {
  listVisibleConnections,
  nameFailures,
} from '@tuturuuu/utils/calendar-visible-connections';
import { decryptEventsFromStorage } from '@/lib/workspace-encryption';

interface RouteParams {
  wsId: string;
}

type DashboardRunRow = {
  id?: string;
  status: string | null;
  start_time: string | null;
  cooldown_remaining_seconds?: number | null;
};
type LocalEventRow = {
  id: string;
  title: string;
  description: string;
  location: string | null;
  start_at: string;
  end_at: string;
  color: string | null;
  is_encrypted?: boolean;
};

const SYNC_SWITCHED_OFF_MESSAGE =
  'Nothing was synced, because this sync is switched off in the calendar settings.';
const MANUAL_COOLDOWN_MS = 30 * 1000;
const RUNNING_LOCK_MS = 5 * 60 * 1000;

function jsonError(
  error: string,
  status: number,
  extra?: Record<string, unknown>
) {
  return NextResponse.json({ error, ...extra }, { status });
}

async function verifyWorkspaceAccess(
  request: NextRequest,
  wsId: string
): Promise<{ userId: string | null; isCronAuth: boolean } | NextResponse> {
  const cronSecret =
    process.env.CRON_SECRET ?? process.env.VERCEL_CRON_SECRET ?? '';
  const authHeader = request.headers.get('Authorization');
  const isCronAuth = cronSecret && authHeader === `Bearer ${cronSecret}`;

  if (isCronAuth) {
    return { userId: null, isCronAuth: true };
  }

  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: true,
  });
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;

  const membership = await verifyWorkspaceMembershipType({
    wsId: wsId,
    userId: user.id,
    supabase: supabase,
  });

  if (membership.error === 'membership_lookup_failed') {
    return jsonError('Failed to verify workspace access', 500);
  }

  if (!membership.ok) {
    return jsonError("You don't have access to this workspace", 403);
  }

  return { userId: user.id, isCronAuth: false };
}

/**
 * Failing calendars in the answer carry only names the person may see. The
 * run is recorded by now, so names that can't be checked are left out.
 */
async function showSummary<Summary extends object>(
  sbAdmin: Parameters<typeof listVisibleConnections>[0],
  { userId, wsId }: { userId: string | null; wsId: string },
  summary: Summary
): Promise<Summary> {
  const failures =
    'failedCalendars' in summary
      ? (summary.failedCalendars as CalendarSyncFailure[])
      : [];
  if (!failures.length || !userId) return summary;

  const visible = await listVisibleConnections(sbAdmin, { userId, wsId }).catch(
    () => []
  );
  return { ...summary, failedCalendars: nameFailures(failures, visible) };
}

async function getRecentRunState(sbAdmin: any, wsId: string) {
  const { data } = await sbAdmin
    .from('calendar_sync_dashboard')
    .select('id, status, start_time, cooldown_remaining_seconds')
    .eq('ws_id', wsId)
    .order('start_time', { ascending: false })
    .limit(5);

  const recentRuns = (data ?? []) as DashboardRunRow[];
  const nowMs = Date.now();
  const running = recentRuns.find((run) => {
    if (run.status !== 'running' || !run.start_time) return false;
    const startedAtMs = new Date(run.start_time).getTime();
    return !Number.isNaN(startedAtMs) && nowMs - startedAtMs < RUNNING_LOCK_MS;
  });
  const latest = recentRuns[0];
  const latestStartMs = latest?.start_time
    ? new Date(latest.start_time).getTime()
    : 0;

  return {
    running,
    retryAfterSeconds:
      latestStartMs && nowMs - latestStartMs < MANUAL_COOLDOWN_MS
        ? Math.max(
            1,
            Math.ceil((MANUAL_COOLDOWN_MS - (nowMs - latestStartMs)) / 1000)
          )
        : null,
  };
}

/** Sending events to connected calendars needs `manage_calendar`. */
async function canSendToCalendars(
  sbAdmin: any,
  { userId, wsId }: { userId: string; wsId: string }
): Promise<boolean> {
  const { data, error } = await sbAdmin.rpc('has_workspace_permission', {
    p_ws_id: wsId,
    p_user_id: userId,
    p_permission: 'manage_calendar',
  });
  if (error) throw new Error('Failed to verify calendar permission');
  return data === true;
}

async function clearStaleRunningSyncRuns(sbAdmin: any, wsId: string) {
  const staleThresholdIso = new Date(
    Date.now() - RUNNING_LOCK_MS
  ).toISOString();

  const { error } = await sbAdmin
    .from('calendar_sync_dashboard')
    .update({
      status: 'failed',
      end_time: new Date().toISOString(),
      error_message: 'Sync run timed out before completion',
    })
    .eq('ws_id', wsId)
    .eq('status', 'running')
    .lt('start_time', staleThresholdIso);

  if (error) {
    console.error('Failed to clear stale calendar sync runs', {
      wsId,
      error,
    });
  }
}

async function resolveSyncTriggerUserId(args: {
  sbAdmin: any;
  wsId: string;
  fallbackUserId: string | null;
}) {
  if (args.fallbackUserId) {
    return args.fallbackUserId;
  }

  const { data: workspaceRow, error } = await args.sbAdmin
    .from('workspaces')
    .select('creator_id')
    .eq('id', args.wsId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return workspaceRow?.creator_id ?? null;
}

async function syncTuturuuuOutbound(args: {
  sbAdmin: any;
  wsId: string;
  userId: string;
  rangeStart: string;
  rangeEnd: string;
  settingsAvailable: boolean;
}) {
  if (!args.settingsAvailable) {
    return {
      created: 0,
      failed: 0,
      processedEvents: 0,
      provider: null as string | null,
    };
  }
  const source = await resolveOutboundSyncSource({
    sbAdmin: args.sbAdmin,
    wsId: args.wsId,
    userId: args.userId,
  });
  if (!source) {
    return {
      created: 0,
      failed: 0,
      processedEvents: 0,
      provider: null as string | null,
    };
  }
  const { data: rows, error } = await args.sbAdmin
    .from('workspace_calendar_events')
    .select('*')
    .eq('ws_id', args.wsId)
    .or('provider.eq.tuturuuu,provider.is.null')
    .is('external_event_id', null)
    .gte('start_at', args.rangeStart)
    .lte('start_at', args.rangeEnd)
    .in('sync_status', ['local_only', 'failed'])
    .order('start_at', { ascending: true })
    .limit(250);
  if (error) throw error;
  await assertLegacyCalendarWriteAllowed({
    sbAdmin: args.sbAdmin,
    wsId: args.wsId,
    userId: args.userId,
    eventIds: (rows ?? []).map((row: LocalEventRow) => row.id),
    blockCandidate:
      source.provider === 'google' &&
      process.env.CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED === 'true',
  });
  const storedEvents = (rows ?? []) as LocalEventRow[];
  const localEvents = (await decryptEventsFromStorage(
    storedEvents,
    args.wsId
  )) as LocalEventRow[];
  let created = 0;
  let failed = 0;
  for (const [index, event] of localEvents.entries()) {
    try {
      if (isEventTextUnavailable(storedEvents[index] ?? event, event))
        throw new Error(EVENT_TEXT_UNAVAILABLE_MESSAGE);
      const providerResult = await createProviderEvent({
        source,
        event: {
          title: event.title,
          description: event.description ?? '',
          location: event.location ?? '',
          start_at: event.start_at,
          end_at: event.end_at,
          color: DefaultCalendarEventColorSchema.parse(
            event.color ?? undefined
          ),
        },
      });
      if (!providerResult) continue;
      const { error: updateError } = await args.sbAdmin
        .from('workspace_calendar_events')
        .update({
          provider: providerResult.provider,
          source_calendar_id: source.workspaceCalendarId,
          external_calendar_id: providerResult.externalCalendarId,
          external_event_id: providerResult.externalEventId,
          google_calendar_id:
            providerResult.provider === 'google'
              ? providerResult.externalCalendarId
              : null,
          google_event_id:
            providerResult.provider === 'google'
              ? providerResult.externalEventId
              : null,
          last_synced_at: new Date().toISOString(),
          sync_error: null,
          sync_status: 'synced',
        })
        .eq('id', event.id)
        .eq('ws_id', args.wsId);
      if (updateError) throw updateError;
      created += 1;
    } catch (syncError) {
      failed += 1;
      const message =
        syncError instanceof Error
          ? syncError.message
          : 'External calendar sync failed';
      await args.sbAdmin
        .from('workspace_calendar_events')
        .update({
          sync_error: message.slice(0, 1000),
          sync_status: 'failed',
        })
        .eq('id', event.id)
        .eq('ws_id', args.wsId);
      console.warn('Failed to outbound-sync Tuturuuu calendar event', {
        wsId: args.wsId,
        eventId: event.id,
        provider: source.provider,
        code: classifyCalendarSyncError(syncError),
      });
    }
  }
  return {
    created,
    failed,
    processedEvents: localEvents.length,
    provider: source.provider,
  };
}
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  let dashboardRunId: string | null = null;
  let sbAdmin: any = null;
  try {
    const { wsId } = await params;

    if (!validate(wsId)) {
      return jsonError('Invalid workspace ID', 400);
    }

    const access = await verifyWorkspaceAccess(request, wsId);
    if (access instanceof NextResponse) {
      return access;
    }

    const body = await request.json().catch(() => ({}));
    const direction = body?.direction ?? 'inbound';
    if (!['inbound', 'outbound', 'both'].includes(direction)) {
      return jsonError('Invalid sync direction', 400);
    }
    // Background privileges come from verified server credentials, never JSON.
    const source = access.isCronAuth ? 'vercel_cron' : 'manual';

    checkProviderSyncBudget();
    sbAdmin = (await createSyncAdminClient()) as any;
    // Bringing events in is open to every member of the workspace.
    if (
      access.userId &&
      direction !== 'inbound' &&
      !(await canSendToCalendars(sbAdmin, { userId: access.userId, wsId }))
    ) {
      return jsonError(
        'You need the manage_calendar permission to send events to connected calendars',
        403
      );
    }
    await clearStaleRunningSyncRuns(sbAdmin, wsId);
    const recentState = await getRecentRunState(sbAdmin, wsId);
    const triggeredBy = await resolveSyncTriggerUserId({
      sbAdmin,
      wsId,
      fallbackUserId: access.userId,
    });

    if (!triggeredBy) {
      return jsonError('Failed to resolve sync actor', 500);
    }

    const syncPreferences = await getCalendarSyncPreferences({
      sbAdmin,
      wsId,
      userId: triggeredBy,
    });
    const shouldRunInbound =
      syncPreferences.inboundSyncEnabled &&
      (direction === 'inbound' || direction === 'both');
    const shouldRunOutbound =
      syncPreferences.outboundSyncEnabled &&
      (direction === 'outbound' || direction === 'both');
    // A run that would do nothing is not recorded, so the calendar doesn't look
    // synced and nobody has to wait for it.
    if (!shouldRunInbound && !shouldRunOutbound) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        code: 'sync_switched_off',
        direction,
        message: SYNC_SWITCHED_OFF_MESSAGE,
      });
    }

    if (recentState.running) {
      return NextResponse.json(
        {
          ok: true,
          alreadyRunning: true,
          code: 'sync_already_running',
          retryAfterSeconds: recentState.retryAfterSeconds,
        },
        { status: 202 }
      );
    }

    if (recentState.retryAfterSeconds && source !== 'vercel_cron') {
      return jsonError('Sync cooldown active', 429, {
        code: 'sync_cooldown_active',
        retryAfterSeconds: recentState.retryAfterSeconds,
      });
    }

    const { data: dashboardRow, error: dashboardInsertError } = await (
      sbAdmin as any
    )
      .from('calendar_sync_dashboard')
      .insert({
        ws_id: wsId,
        triggered_by: triggeredBy,
        status: 'running',
        type: source === 'vercel_cron' ? 'background' : 'manual',
        source: shouldRunInbound ? direction : 'outbound',
        triggered_from: source,
        start_time: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (dashboardInsertError || !dashboardRow) {
      console.error('Failed to insert calendar sync dashboard row', {
        wsId,
        direction,
        source,
        triggeredBy,
        dashboardInsertError,
      });
      return jsonError('Failed to start sync run', 500);
    }
    dashboardRunId = (dashboardRow as { id: string }).id;

    const rangeStart = new Date(
      Date.now() - 60 * 24 * 60 * 60 * 1000
    ).toISOString();
    const rangeEnd = new Date(
      Date.now() + 90 * 24 * 60 * 60 * 1000
    ).toISOString();

    const googleSummary = shouldRunInbound
      ? await syncGoogleInbound({
          sbAdmin,
          wsId,
          rangeStart,
          rangeEnd,
          userIdForFallback: triggeredBy,
          settingsAvailable: syncPreferences.settingsAvailable,
        })
      : {
          inserted: 0,
          updated: 0,
          deleted: 0,
          processedConnections: 0,
          failedConnections: 0,
        };

    const microsoftSummary = shouldRunInbound
      ? await syncMicrosoftInbound({
          sbAdmin,
          wsId,
          rangeStart,
          rangeEnd,
          settingsAvailable: syncPreferences.settingsAvailable,
        })
      : {
          inserted: 0,
          updated: 0,
          deleted: 0,
          processedAccounts: 0,
        };

    const outboundSummary = shouldRunOutbound
      ? await syncTuturuuuOutbound({
          sbAdmin,
          wsId,
          userId: triggeredBy,
          rangeStart,
          rangeEnd,
          settingsAvailable: syncPreferences.settingsAvailable,
        })
      : {
          created: 0,
          failed: 0,
          processedEvents: 0,
          provider: null as string | null,
        };

    const partialFailure =
      (googleSummary.failedConnections ?? 0) > 0 ||
      outboundSummary.failed > 0 ||
      ('failedAccounts' in microsoftSummary &&
        microsoftSummary.failedAccounts > 0);
    const googleFailure =
      'failureType' in googleSummary && googleSummary.failureType;
    const microsoftFailure =
      'failureType' in microsoftSummary && microsoftSummary.failureType;
    const failureType =
      googleFailure === 'auth' || microsoftFailure === 'auth'
        ? 'auth'
        : googleFailure || microsoftFailure || 'partial_failure';
    const completionClient = providerSyncSignal()
      ? await createSyncCompletionClient()
      : sbAdmin;
    const { error: completionError } = await completionClient
      .from('calendar_sync_dashboard')
      .update({
        status: partialFailure ? 'failed' : 'completed',
        error_type: partialFailure ? failureType : null,
        error_stack_trace: serializeSyncFailures([
          ...('failedCalendars' in googleSummary
            ? googleSummary.failedCalendars
            : []),
          ...('failedCalendars' in microsoftSummary
            ? microsoftSummary.failedCalendars
            : []),
        ]),
        error_message: partialFailure
          ? 'Some calendars or events could not be synchronized'
          : null,
        end_time: new Date().toISOString(),
        inserted_events: googleSummary.inserted + microsoftSummary.inserted,
        updated_events:
          googleSummary.updated +
          microsoftSummary.updated +
          outboundSummary.created,
        deleted_events: googleSummary.deleted + microsoftSummary.deleted,
        calendar_connection_count:
          googleSummary.processedConnections +
          microsoftSummary.processedAccounts,
      })
      .eq('id', dashboardRunId);
    if (completionError) {
      console.error('Failed to record calendar sync completion', {
        wsId,
        completionError,
      });
      throw new Error('Failed to record sync completion');
    }

    const viewer = { userId: access.userId, wsId };
    return NextResponse.json({
      ok: !partialFailure,
      partialFailure,
      code: partialFailure ? failureType : undefined,
      direction,
      summary: {
        google: await showSummary(sbAdmin, viewer, googleSummary),
        microsoft: await showSummary(sbAdmin, viewer, microsoftSummary),
        outbound: outboundSummary,
      },
    });
  } catch (error) {
    console.error('Workspace calendar sync failed', {
      code: classifyCalendarSyncError(error),
    });
    if (sbAdmin && dashboardRunId) {
      const completionClient = providerSyncSignal()
        ? await createSyncCompletionClient()
        : sbAdmin;
      await completionClient
        .from('calendar_sync_dashboard')
        .update({
          status: 'failed',
          end_time: new Date().toISOString(),
          error_type: classifyCalendarSyncError(error),
          error_message: sanitizeSyncErrorMessage(
            error instanceof Error ? error.message : 'Internal server error'
          ),
        })
        .eq('id', dashboardRunId);
    }
    return jsonError(
      sanitizeSyncErrorMessage(
        error instanceof Error ? error.message : 'Internal server error'
      ),
      error instanceof LegacyCalendarWriteError ? error.status : 500,
      { code: classifyCalendarSyncError(error) }
    );
  }
}
