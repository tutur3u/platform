import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TablesUpdate } from '@tuturuuu/types';
import {
  MAX_COLOR_LENGTH,
  MAX_LONG_TEXT_LENGTH,
} from '@tuturuuu/utils/constants';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { withPrivateCalendarResponse } from '@/lib/private-calendar-response';
import { z } from 'zod';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import {
  type ConnectionViewer,
  isConnectionId,
  listVisibleConnections,
  showConnection,
} from '@tuturuuu/utils/calendar-visible-connections';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';

const WORKSPACE_CALENDAR_COLORS = new Set([
  'RED',
  'BLUE',
  'GREEN',
  'YELLOW',
  'ORANGE',
  'PURPLE',
  'PINK',
  'INDIGO',
  'CYAN',
  'GRAY',
]);

const createConnectionSchema = z.object({
  wsId: z.string().min(1),
  calendarId: z.string().max(MAX_LONG_TEXT_LENGTH).min(1),
  calendarName: z.string().max(MAX_LONG_TEXT_LENGTH).min(1),
  color: z.string().max(MAX_COLOR_LENGTH).optional(),
  isEnabled: z.boolean().default(true),
  authTokenId: z.guid().optional(),
  accessRole: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
  syncDeleteEnabled: z.boolean().optional(),
  syncInboundEnabled: z.boolean().optional(),
  syncOutboundEnabled: z.boolean().optional(),
});

const updateConnectionSchema = z
  .object({
    // Either id OR (calendarId + wsId) to identify the connection
    id: z.guid().optional(),
    calendarId: z.string().max(MAX_LONG_TEXT_LENGTH).min(1).optional(),
    wsId: z.string().min(1).optional(),
    authTokenId: z.guid().optional(),
    isEnabled: z.boolean().optional(),
    calendarName: z.string().max(MAX_LONG_TEXT_LENGTH).min(1).optional(),
    color: z.string().max(MAX_COLOR_LENGTH).optional(),
    accessRole: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
    syncDeleteEnabled: z.boolean().optional(),
    syncInboundEnabled: z.boolean().optional(),
    syncOutboundEnabled: z.boolean().optional(),
  })
  .refine((data) => data.id || (data.calendarId && data.wsId), {
    message: 'Either id or both calendarId and wsId are required',
  });

async function resolveCalendarConnectionAuth(request: Request) {
  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: { targetApp: ['calendar', 'tasks'] },
  });

  if (!auth.ok) {
    return { auth: null, response: auth.response };
  }

  return { auth, response: null };
}

async function requireWorkspaceAccess({
  supabase,
  userId,
  wsId,
}: {
  supabase: any;
  userId: string;
  wsId: string;
}) {
  const memberCheck = await verifyWorkspaceMembershipType({
    wsId,
    userId,
    supabase,
  });

  if (memberCheck.error === 'membership_lookup_failed') {
    console.error('Calendar connection membership lookup failed:', {
      wsId,
      error: memberCheck.error,
    });
    return NextResponse.json(
      { error: 'Failed to verify workspace access' },
      { status: 500 }
    );
  }

  if (!memberCheck.ok) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return null;
}

/** Needed for everything a person does beyond their own accounts. */
async function requireManageCalendar({
  supabase,
  userId,
  wsId,
}: {
  supabase: any;
  userId: string;
  wsId: string;
}) {
  const { data, error } = await supabase.rpc('has_workspace_permission', {
    p_ws_id: wsId,
    p_user_id: userId,
    p_permission: 'manage_calendar',
  });

  if (error) {
    console.error('Failed to verify calendar permission', { error });
    return NextResponse.json(
      { error: 'Failed to verify calendar permission' },
      { status: 500 }
    );
  }

  if (data !== true) {
    return NextResponse.json(
      { error: 'You do not have permission to manage calendar' },
      { status: 403 }
    );
  }

  return null;
}

/**
 * The server reads and changes connections itself, after the checks of this
 * route, so every answer follows the same rules.
 */
const connectionsClient = () => createAdminClient({ noCookie: true });

async function getConnection(sbAdmin: any, id: string) {
  const { data, error } = await sbAdmin
    .from('calendar_connections')
    .select('ws_id, auth_token_id')
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return data as { auth_token_id: string | null; ws_id: string } | null;
}

/**
 * A connection belongs to the person whose calendar account it uses. They can
 * change everything about it. Someone with `manage_calendar` can switch off or
 * remove any connection, and manage a connection without an account. Answers
 * with what the person may see of it, or with the refusal.
 */
async function requireConnectionAccess({
  accountId,
  endsSync,
  supabase,
  userId,
  wsId,
}: {
  accountId: string | null;
  /** The request only switches the connection off or removes it. */
  endsSync: boolean;
  supabase: any;
  userId: string;
  wsId: string;
}): Promise<
  | { refusal: NextResponse; viewer?: undefined }
  | { refusal?: undefined; viewer: ConnectionViewer }
> {
  if (accountId) {
    const { data, error } = await supabase
      .from('calendar_auth_tokens')
      .select('id')
      .eq('id', accountId)
      .eq('ws_id', wsId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      const ownAccountIds = new Set([accountId]);
      return { viewer: { managesCalendar: false, ownAccountIds } };
    }

    if (!endsSync) {
      return {
        refusal: NextResponse.json(
          { error: 'Only the owner of the calendar account can change this' },
          { status: 403 }
        ),
      };
    }
  }

  const refusal = await requireManageCalendar({ supabase, userId, wsId });
  return refusal
    ? { refusal }
    : { viewer: { managesCalendar: true, ownAccountIds: new Set() } };
}

/** Keeps a write on the account that was checked. */
function filterByAccount(query: any, accountId: string | null) {
  return accountId
    ? query.eq('auth_token_id', accountId)
    : query.is('auth_token_id', null);
}

async function ensureWorkspaceCalendarForConnection(args: {
  wsId: string;
  calendarName: string;
  color?: string | null;
}) {
  const sbAdmin = await createAdminClient();
  const normalizedColor = args.color?.trim().toUpperCase();
  const workspaceCalendarColor =
    normalizedColor && WORKSPACE_CALENDAR_COLORS.has(normalizedColor)
      ? normalizedColor
      : 'BLUE';
  const { data, error } = await (sbAdmin as any)
    .schema('private')
    .from('workspace_calendars')
    .insert({
      ws_id: args.wsId,
      name: args.calendarName,
      color: workspaceCalendarColor,
      calendar_type: 'custom',
      is_system: false,
      position: 100,
    })
    .select('id')
    .single();

  if (error) throw error;
  return (data as { id: string }).id;
}

// GET - List calendar connections for a workspace
async function get(request: Request) {
  const resolvedAuth = await resolveCalendarConnectionAuth(request);

  if (resolvedAuth.response) return resolvedAuth.response;
  const { supabase, user } = resolvedAuth.auth;

  try {
    const url = new URL(request.url);
    const rawWsId = url.searchParams.get('wsId');

    if (!rawWsId) {
      return NextResponse.json(
        { error: 'Missing workspace ID' },
        { status: 400 }
      );
    }

    const wsId = await normalizeWorkspaceId(rawWsId, supabase);

    const accessError = await requireWorkspaceAccess({
      supabase,
      userId: user.id,
      wsId,
    });
    if (accessError) return accessError;

    // The membership check above admits the person; the server then decides
    // per connection what they may see.
    const connections = await listVisibleConnections(
      await connectionsClient(),
      { userId: user.id, wsId }
    );

    return NextResponse.json({ connections });
  } catch (error: any) {
    console.error('Error in GET calendar connections:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST - Create a new calendar connection
async function post(request: Request) {
  const resolvedAuth = await resolveCalendarConnectionAuth(request);

  if (resolvedAuth.response) return resolvedAuth.response;
  const { supabase, user } = resolvedAuth.auth;

  try {
    const body = await request.json();
    const validation = createConnectionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid request data', details: validation.error.issues },
        { status: 400 }
      );
    }

    const {
      wsId: rawWsId,
      calendarId,
      calendarName,
      color,
      isEnabled,
      authTokenId,
      accessRole,
      syncDeleteEnabled,
      syncInboundEnabled,
      syncOutboundEnabled,
    } = validation.data;
    const normalizedWsId = await normalizeWorkspaceId(rawWsId, supabase);
    const accessError = await requireWorkspaceAccess({
      supabase,
      userId: user.id,
      wsId: normalizedWsId,
    });
    if (accessError) return accessError;
    let provider: 'google' | 'microsoft' = 'google';

    if (authTokenId) {
      const { data: authToken, error: authTokenError } = await supabase
        .from('calendar_auth_tokens')
        .select('provider')
        .eq('id', authTokenId)
        .eq('ws_id', normalizedWsId)
        .eq('user_id', user.id)
        .eq('is_active', true)
        .single();

      if (authTokenError || !authToken) {
        return NextResponse.json(
          { error: 'Calendar account not found' },
          { status: 404 }
        );
      }

      provider = authToken.provider as 'google' | 'microsoft';
    } else {
      const permissionError = await requireManageCalendar({
        supabase,
        userId: user.id,
        wsId: normalizedWsId,
      });
      if (permissionError) return permissionError;
    }

    const sbAdmin = await connectionsClient();
    let duplicateQuery = sbAdmin
      .from('calendar_connections')
      .select('id')
      .eq('ws_id', normalizedWsId)
      .eq('calendar_id', calendarId)
      .eq('provider', provider);

    duplicateQuery = filterByAccount(duplicateQuery, authTokenId ?? null);

    const { data: duplicateConnection, error: duplicateError } =
      await duplicateQuery.maybeSingle();

    if (duplicateError) {
      throw duplicateError;
    }

    if (duplicateConnection) {
      return NextResponse.json(
        { error: 'This calendar is already connected to this workspace' },
        { status: 409 }
      );
    }

    if (
      await isConnectionId(sbAdmin, { id: calendarId, wsId: normalizedWsId })
    ) {
      return NextResponse.json(
        { error: 'Choose a calendar of the connected account' },
        { status: 400 }
      );
    }

    const workspaceCalendarId = await ensureWorkspaceCalendarForConnection({
      wsId: normalizedWsId,
      calendarName,
      color,
    });

    const { data: connection, error: insertError } = await sbAdmin
      .from('calendar_connections')
      .insert({
        ws_id: normalizedWsId,
        calendar_id: calendarId,
        calendar_name: calendarName,
        color: color || null,
        is_enabled: isEnabled,
        auth_token_id: authTokenId || null,
        provider,
        access_role: accessRole || 'writer',
        workspace_calendar_id: workspaceCalendarId,
        sync_delete_enabled: syncDeleteEnabled ?? true,
        sync_inbound_enabled: syncInboundEnabled ?? true,
        sync_outbound_enabled: syncOutboundEnabled ?? false,
      } as any)
      .select()
      .single();

    if (insertError) {
      console.error('Error creating calendar connection', {
        code: insertError.code,
      });

      // Check for unique constraint violation
      if (insertError.code === '23505') {
        return NextResponse.json(
          { error: 'This calendar is already connected to this workspace' },
          { status: 409 }
        );
      }

      return NextResponse.json(
        { error: 'Failed to create calendar connection' },
        { status: 500 }
      );
    }

    // A new connection uses the person's own account, or none.
    const shown = showConnection(connection, {
      managesCalendar: !authTokenId,
      ownAccountIds: new Set(authTokenId ? [authTokenId] : []),
    });
    return NextResponse.json({ connection: shown }, { status: 201 });
  } catch (error: any) {
    console.error('Error in POST calendar connection:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH - Update a calendar connection
async function patch(request: Request) {
  const resolvedAuth = await resolveCalendarConnectionAuth(request);

  if (resolvedAuth.response) return resolvedAuth.response;
  const { supabase, user } = resolvedAuth.auth;

  try {
    const body = await request.json();
    const validation = updateConnectionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid request data', details: validation.error.issues },
        { status: 400 }
      );
    }

    const { id, calendarId, wsId, authTokenId, ...updates } = validation.data;
    const normalizedWsId = wsId
      ? await normalizeWorkspaceId(wsId, supabase)
      : null;
    // An id identifies the row on its own, so authorize against the row's
    // workspace and reject a body wsId that points somewhere else.
    const sbAdmin = await connectionsClient();
    const existing = id ? await getConnection(sbAdmin, id) : null;
    const connectionWsId = existing?.ws_id ?? null;
    if (
      id &&
      (!connectionWsId || (normalizedWsId && connectionWsId !== normalizedWsId))
    ) {
      return NextResponse.json(
        { error: 'Calendar connection not found' },
        { status: 404 }
      );
    }
    const targetWsId = connectionWsId ?? normalizedWsId;

    if (!targetWsId) {
      return NextResponse.json(
        { error: 'Calendar connection not found' },
        { status: 404 }
      );
    }

    const accessError = await requireWorkspaceAccess({
      supabase,
      userId: user.id,
      wsId: targetWsId,
    });
    if (accessError) return accessError;

    const accountId = (existing ? existing.auth_token_id : authTokenId) ?? null;
    const access = await requireConnectionAccess({
      accountId,
      endsSync:
        updates.isEnabled === false && Object.keys(updates).length === 1,
      supabase,
      userId: user.id,
      wsId: targetWsId,
    });
    if (access.refusal) return access.refusal;

    // Build the update object dynamically
    const updateData: TablesUpdate<'calendar_connections'> = {};
    if (updates.isEnabled !== undefined)
      updateData.is_enabled = updates.isEnabled;
    if (updates.calendarName !== undefined)
      updateData.calendar_name = updates.calendarName;
    if (updates.color !== undefined) updateData.color = updates.color;
    if (updates.accessRole !== undefined) {
      (updateData as any).access_role = updates.accessRole;
    }
    if (updates.syncDeleteEnabled !== undefined) {
      (updateData as any).sync_delete_enabled = updates.syncDeleteEnabled;
    }
    if (updates.syncInboundEnabled !== undefined) {
      (updateData as any).sync_inbound_enabled = updates.syncInboundEnabled;
    }
    if (updates.syncOutboundEnabled !== undefined) {
      (updateData as any).sync_outbound_enabled = updates.syncOutboundEnabled;
    }

    // Build the query based on whether we have id or calendarId+wsId
    let query = sbAdmin
      .from('calendar_connections')
      .update(updateData)
      .eq('ws_id', targetWsId);

    if (id) {
      query = query.eq('id', id);
    } else if (calendarId) {
      query = query.eq('calendar_id', calendarId);
    }
    query = filterByAccount(query, accountId);

    // Update the calendar connection
    const { data: connection, error: updateError } = await query
      .select()
      .single();

    if (updateError) {
      console.error('Error updating calendar connection', {
        code: updateError.code,
      });
      return NextResponse.json(
        { error: 'Failed to update calendar connection' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { connection: showConnection(connection, access.viewer) },
      { status: 200 }
    );
  } catch (error: any) {
    console.error('Error in PATCH calendar connection:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE - Delete a calendar connection
async function removeConnection(request: Request) {
  const resolvedAuth = await resolveCalendarConnectionAuth(request);

  if (resolvedAuth.response) return resolvedAuth.response;
  const { supabase, user } = resolvedAuth.auth;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { error: 'Missing connection ID' },
        { status: 400 }
      );
    }

    const sbAdmin = await connectionsClient();
    const existing = await getConnection(sbAdmin, id);
    if (!existing) {
      return NextResponse.json(
        { error: 'Calendar connection not found' },
        { status: 404 }
      );
    }
    const { auth_token_id: accountId, ws_id: wsId } = existing;

    const accessError = await requireWorkspaceAccess({
      supabase,
      userId: user.id,
      wsId,
    });
    if (accessError) return accessError;

    const access = await requireConnectionAccess({
      accountId,
      endsSync: true,
      supabase,
      userId: user.id,
      wsId,
    });
    if (access.refusal) return access.refusal;

    // Delete only inside the authorized workspace, so a row that moved or a
    // stale lookup can never remove another workspace's connection.
    const { data: deleted, error: deleteError } = await filterByAccount(
      sbAdmin
        .from('calendar_connections')
        .delete()
        .eq('id', id)
        .eq('ws_id', wsId),
      accountId
    ).select('id');

    if (deleteError) {
      console.error('Error deleting calendar connection:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete calendar connection' },
        { status: 500 }
      );
    }

    if (!deleted?.length) {
      return NextResponse.json(
        { error: 'Calendar connection not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error: any) {
    console.error('Error in DELETE calendar connection:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export const GET = withPrivateCalendarResponse(get);
export const POST = withPrivateCalendarResponse(post);
export const PATCH = withPrivateCalendarResponse(patch);
export const DELETE = withPrivateCalendarResponse(removeConnection);
