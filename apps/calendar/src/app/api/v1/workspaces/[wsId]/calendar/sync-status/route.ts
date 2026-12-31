import type { VisibleCalendarConnection } from '@tuturuuu/internal-api/calendar';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import {
  readSyncFailures,
  sanitizeSyncErrorMessage,
} from '@/lib/calendar/sync-diagnostics';
import {
  classifyCalendarSyncHealth,
  type SyncDashboardRecord,
} from '@/lib/calendar/sync-health';
import { isCalendarImportSwitchedOff } from '@/lib/calendar/sync-preferences';
import {
  nameFailures,
  readConnections,
} from '@tuturuuu/utils/calendar-visible-connections';

interface RouteParams {
  wsId: string;
}

interface OwnedAccount {
  id: string;
  provider: string;
  account_email: string | null;
  account_name: string | null;
  expires_at: string | null;
  is_active: boolean;
}

type DashboardRow = SyncDashboardRecord & { error_stack_trace: string | null };

type ConnectionsRead = Awaited<ReturnType<typeof readConnections>>;

type StatusRead<Row> = {
  data: Row[] | null;
  error: { code: string } | null;
};

/** The part of a visible connection that belongs to the sync status. */
function showSyncedConnection(shown: VisibleCalendarConnection) {
  return {
    id: shown.id,
    auth_token_id: shown.auth_token_id ?? null,
    calendar_id: shown.calendar_id,
    calendar_name: shown.calendar_name,
    is_enabled: shown.is_enabled,
    name_hidden: shown.name_hidden,
    owner: shown.owner,
    sync_inbound_enabled: shown.sync_inbound_enabled,
  };
}

async function readStatusSection<Row>(
  read: () => PromiseLike<StatusRead<Row>>
): Promise<StatusRead<Row>> {
  try {
    return await read();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return {
      data: null,
      error: { code: typeof code === 'string' ? code : 'unknown' },
    };
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    await connection();
    const { wsId } = await params;

    if (!validate(wsId)) {
      return NextResponse.json(
        { error: 'Invalid workspace ID' },
        { status: 400 }
      );
    }

    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: true,
    });
    if (!auth.ok) return auth.response;
    const { user } = auth;
    const supabase = auth.supabase;
    const membership = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json(
        { error: "You don't have access to this workspace" },
        { status: 403 }
      );
    }

    // Connections and sync history are read by the server. The workspace
    // membership check above authorizes only what is sent below: the bounded
    // history of this workspace, and of each connection what this person may
    // see.
    const admin = createAdminClient({ noCookie: true });
    const [
      accountsResult,
      connectionsResult,
      dashboardResult,
      importOffResult,
    ] = await Promise.all([
      readStatusSection<OwnedAccount>(() =>
        supabase
          .from('calendar_auth_tokens')
          .select(
            'id, provider, account_email, account_name, expires_at, is_active'
          )
          .eq('ws_id', wsId)
          .eq('user_id', user.id)
          .order('created_at', { ascending: true })
      ),
      readStatusSection<ConnectionsRead>(async () => ({
        data: [await readConnections(await admin, { userId: user.id, wsId })],
        error: null,
      })),
      readStatusSection<DashboardRow>(async () =>
        (await admin)
          .from('calendar_sync_dashboard')
          .select(
            'status, source, start_time, end_time, error_message, error_type, error_stack_trace, cooldown_remaining_seconds'
          )
          .eq('ws_id', wsId)
          .order('start_time', { ascending: false })
          .limit(10)
      ),
      readStatusSection<boolean>(async () => ({
        data: [
          await isCalendarImportSwitchedOff({
            sbAdmin: await admin,
            userId: user.id,
            wsId,
          }),
        ],
        error: null,
      })),
    ]);

    const failedReads = [
      { source: 'accounts', error: accountsResult.error },
      { source: 'connections', error: connectionsResult.error },
      { source: 'dashboard', error: dashboardResult.error },
    ].flatMap(({ source, error }) =>
      error
        ? [
            {
              source,
              code: /^[A-Z0-9]{5,10}$/.test(error.code)
                ? error.code
                : 'unknown',
            },
          ]
        : []
    );
    if (failedReads.length) {
      console.error('Calendar sync status reads failed', { failedReads });
    }
    if (failedReads.length === 3) {
      return NextResponse.json(
        { error: 'Failed to load sync status' },
        { status: 500 }
      );
    }

    // The setting only softens a warning, so without it the warning stays.
    if (importOffResult.error) {
      console.error('Calendar import setting could not be read');
    }

    const unavailable = failedReads.map(({ source }) => source);
    const ownedAccounts = accountsResult.error
      ? []
      : (accountsResult.data ?? []);
    const accounts = ownedAccounts
      .filter((account) => account.is_active)
      .map(({ is_active: _, ...account }) => account);
    const inactiveAccountIds = new Set(
      ownedAccounts.filter((account) => !account.is_active).map(({ id }) => id)
    );
    const { rows, visible } = connectionsResult.data?.[0] ?? {
      rows: [],
      visible: [],
    };
    const recentRuns = dashboardResult.error
      ? []
      : (dashboardResult.data ?? []);
    const health = classifyCalendarSyncHealth({
      hasEnabledConnections: rows.some(
        (connection) =>
          connection.is_enabled && connection.sync_inbound_enabled !== false
      ),
      hasOrphanedConnections: rows.some(
        (connection) =>
          connection.is_enabled &&
          connection.sync_inbound_enabled !== false &&
          connection.auth_token_id &&
          inactiveAccountIds.has(connection.auth_token_id)
      ),
      accounts: accounts.map((account) => ({
        provider: account.provider as 'google' | 'microsoft',
        expires_at: account.expires_at,
      })),
      importSwitchedOff: importOffResult.data?.[0] === true,
      recentRuns,
    });

    return NextResponse.json({
      health: unavailable.length
        ? { ...health, state: 'degraded', reason: 'status_unavailable' }
        : health,
      unavailable,
      failedCalendars: nameFailures(
        readSyncFailures(recentRuns[0]?.error_stack_trace).filter((failure) =>
          rows.some(
            (connection) =>
              connection.id === failure.connectionId &&
              connection.is_enabled &&
              connection.sync_inbound_enabled !== false
          )
        ),
        visible
      ),
      accountsSummary: {
        total: accounts.length,
        google: accounts.filter((account) => account.provider === 'google')
          .length,
        microsoft: accounts.filter(
          (account) => account.provider === 'microsoft'
        ).length,
      },
      connectionsSummary: {
        total: rows.length,
        enabled: rows.filter((connection) => connection.is_enabled).length,
      },
      accounts,
      connections: visible.map(showSyncedConnection),
      recentRuns: recentRuns.map(
        ({ error_stack_trace: _, source: _source, error_message, ...run }) => ({
          ...run,
          error_message: error_message
            ? sanitizeSyncErrorMessage(error_message)
            : error_message,
        })
      ),
      cron: {
        inbound: '*/15 * * * *',
        scheduler: '0 * * * *',
        health: '*/30 * * * *',
      },
    });
  } catch (error) {
    console.error('Error in calendar sync status route:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
