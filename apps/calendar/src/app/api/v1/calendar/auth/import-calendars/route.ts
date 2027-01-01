import { google, OAuth2Client } from '@tuturuuu/google';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { isKnownPersonalWorkspace } from '@/lib/calendar/known-personal-workspace';
import { listVisibleConnections } from '@tuturuuu/utils/calendar-visible-connections';

export async function POST(request: Request) {
  try {
    const { wsId } = await request.json();

    if (!wsId) {
      return NextResponse.json({ error: 'wsId is required' }, { status: 400 });
    }

    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: true,
    });

    if (!auth.ok) {
      return NextResponse.json(
        { error: 'User not authenticated' },
        { status: 401 }
      );
    }
    const { supabase, user } = auth;

    const membership = await verifyWorkspaceMembershipType({
      wsId,
      userId: user.id,
      supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Get the caller's own Google account in this workspace
    const { data: googleTokens, error: tokensError } = await supabase
      .from('calendar_auth_tokens')
      .select('id, access_token, refresh_token')
      .eq('user_id', user.id)
      .eq('ws_id', wsId)
      .eq('provider', 'google')
      .eq('is_active', true)
      .single();

    if (tokensError || !googleTokens?.access_token) {
      return NextResponse.json(
        { error: 'Google Calendar not connected for this workspace' },
        { status: 400 }
      );
    }

    // Initialize Google Calendar API client
    const oauth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET
    );

    oauth2Client.setCredentials({
      access_token: googleTokens.access_token,
      refresh_token: googleTokens.refresh_token,
    });

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    // Fetch all calendars from Google
    const calendarListResponse = await calendar.calendarList.list();
    const calendars = calendarListResponse.data.items || [];

    console.log(`Found ${calendars.length} calendars from Google`);

    // Get existing connections to avoid duplicates. The server reads and adds
    // them for the member checked above.
    const sbAdmin = await createAdminClient({ noCookie: true });
    const { data: existingConnections } = await sbAdmin
      .from('calendar_connections')
      .select('calendar_id')
      .eq('ws_id', wsId);

    const existingCalendarIds = new Set(
      existingConnections?.map((c) => c.calendar_id) || []
    );

    // Create calendar connections for calendars that don't exist yet. In a team
    // they start switched off.
    const isPersonal = await isKnownPersonalWorkspace(supabase, wsId);
    const newConnections = [];
    for (const cal of calendars) {
      if (!cal.id || existingCalendarIds.has(cal.id)) {
        continue;
      }

      newConnections.push({
        ws_id: wsId,
        auth_token_id: googleTokens.id,
        provider: 'google',
        calendar_id: cal.id,
        calendar_name: cal.summary || cal.id,
        color: cal.backgroundColor || null,
        // Enable by default unless explicitly not selected
        is_enabled: isPersonal && cal.selected !== false,
      });
    }

    // Insert new connections in batch
    if (newConnections.length > 0) {
      const { error: insertError } = await sbAdmin
        .from('calendar_connections')
        .insert(newConnections);

      if (insertError) {
        console.error('Error inserting calendar connections', {
          code: insertError.code,
        });
        return NextResponse.json(
          { error: 'Failed to import calendar connections' },
          { status: 500 }
        );
      }
    }

    // All connections after the import, as this person may see them
    const connections = await listVisibleConnections(sbAdmin, {
      userId: user.id,
      wsId,
    });

    return NextResponse.json({
      success: true,
      message: 'Calendars imported successfully',
      imported: newConnections.length,
      total: connections.length,
      connections,
    });
  } catch (error) {
    console.error('Error importing calendars:', error);
    return NextResponse.json(
      {
        error: 'Failed to import calendars',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
