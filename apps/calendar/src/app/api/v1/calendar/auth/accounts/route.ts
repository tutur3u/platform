/**
 * Calendar Accounts Management API
 *
 * CRUD operations for managing connected calendar accounts.
 * GET - List all connected accounts for a workspace
 * DELETE - Disconnect an account
 */

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { withPrivateCalendarResponse } from '@/lib/private-calendar-response';
import { z } from 'zod';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { releaseDefaultCalendar } from '@/lib/calendar/release-default-calendar';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';

const accountsQuerySchema = z.object({
  wsId: z.string().max(MAX_NAME_LENGTH),
});

const disconnectQuerySchema = z.object({
  accountId: z.string().max(MAX_LONG_TEXT_LENGTH),
  wsId: z.string().max(MAX_NAME_LENGTH),
});

async function get(request: Request): Promise<NextResponse> {
  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: { targetApp: ['calendar', 'tasks'] },
  });

  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;

  const url = new URL(request.url);
  const queryParams = Object.fromEntries(url.searchParams.entries());

  const result = accountsQuerySchema.safeParse(queryParams);
  if (!result.success) {
    return NextResponse.json(
      { error: 'Missing or invalid workspace ID' },
      { status: 400 }
    );
  }

  const { wsId } = result.data;
  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  try {
    const { data: accounts, error } = await supabase
      .from('calendar_auth_tokens')
      .select(
        'id, provider, account_email, account_name, is_active, created_at, expires_at'
      )
      .eq('user_id', user.id)
      .eq('ws_id', normalizedWsId)
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Error fetching accounts:', error);
      return NextResponse.json(
        { error: 'Failed to fetch accounts' },
        { status: 500 }
      );
    }

    // Group accounts by provider
    const grouped = {
      google: accounts?.filter((a) => a.provider === 'google') || [],
      microsoft: accounts?.filter((a) => a.provider === 'microsoft') || [],
    };

    // Accounts sync quarantined after the provider rejected their credential.
    // Best effort: the list is empty while the quarantine columns are pending.
    const { data: needsReconnect, error: reconnectError } = await supabase
      .from('calendar_auth_tokens')
      .select(
        'id, provider, account_email, account_name, deactivated_reason, deactivated_at'
      )
      .eq('user_id', user.id)
      .eq('ws_id', normalizedWsId)
      .eq('is_active', false)
      .not('deactivated_reason', 'is', null)
      .order('deactivated_at', { ascending: false });
    if (reconnectError)
      console.warn('Calendar reconnect list unavailable', {
        code: reconnectError.code,
      });

    return NextResponse.json(
      {
        accounts: accounts || [],
        grouped,
        total: accounts?.length || 0,
        needsReconnect: reconnectError ? [] : (needsReconnect ?? []),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error in GET /api/v1/calendar/auth/accounts:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const auth = await resolveSessionAuthContext(request, {
    allowAppSessionAuth: { targetApp: ['calendar', 'tasks'] },
  });

  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;

  const url = new URL(request.url);
  const queryParams = Object.fromEntries(url.searchParams.entries());

  const result = disconnectQuerySchema.safeParse(queryParams);
  if (!result.success) {
    return NextResponse.json(
      { error: 'Missing accountId or wsId' },
      { status: 400 }
    );
  }

  const { accountId, wsId } = result.data;
  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  try {
    const sbAdmin = await createAdminClient();

    // First, verify the account belongs to this user and workspace
    const { data: account, error: fetchError } = await supabase
      .from('calendar_auth_tokens')
      .select('id, provider, account_email')
      .eq('id', accountId)
      .eq('user_id', user.id)
      .eq('ws_id', normalizedWsId)
      .single();

    if (fetchError || !account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }

    // Soft delete the account row so reconnect can reuse the same provider/email
    // record, but clear OAuth secrets immediately.
    const { error: updateError } = await sbAdmin
      .from('calendar_auth_tokens')
      .update({
        access_token: '',
        expires_at: null,
        is_active: false,
        refresh_token: '',
      })
      .eq('id', accountId)
      .eq('user_id', user.id)
      .eq('ws_id', normalizedWsId);

    if (updateError) {
      console.error('Error disconnecting account:', updateError);
      return NextResponse.json(
        { error: 'Failed to disconnect account' },
        { status: 500 }
      );
    }

    // Also disable calendar connections for this account
    const { error: connectionsError } = await sbAdmin
      .from('calendar_connections')
      .update({ is_enabled: false })
      .eq('auth_token_id', accountId)
      .eq('ws_id', normalizedWsId);

    if (connectionsError) {
      console.error('Error disabling calendar connections:', connectionsError);
      // We don't return error here because the main account is already disconnected
    }

    try {
      await releaseDefaultCalendar({
        sbAdmin,
        wsId: normalizedWsId,
        accountId,
      });
    } catch (releaseError) {
      // The account is already disconnected, and the event window still offers
      // every other calendar when a default can no longer be used.
      console.error('Error releasing the default calendar:', releaseError);
    }

    return NextResponse.json(
      {
        success: true,
        message: `${account.provider} account ${account.account_email || ''} disconnected`,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error in DELETE /api/v1/calendar/auth/accounts:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export const GET = withPrivateCalendarResponse(get);
