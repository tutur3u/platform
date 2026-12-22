import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import {
  CLI_CALENDAR_READ_AUTH,
  getCliCalendarRead,
  refuseCliCalendarRead,
} from '@/lib/cli-calendar-read';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  try {
    const { wsId: rawWsId } = await params;

    const cliRead = getCliCalendarRead(request);
    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: cliRead ? CLI_CALENDAR_READ_AUTH : true,
    });
    if (!auth.ok) return auth.response;
    const { user } = auth;
    const supabase = auth.supabase;
    // The CLI sends `personal` when no workspace is selected.
    const wsId = await normalizeWorkspaceId(rawWsId, supabase);
    const memberCheck = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (memberCheck.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!memberCheck.ok) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    const cliRefusal =
      cliRead &&
      (await refuseCliCalendarRead({
        cliRead,
        supabase,
        userId: user.id,
        wsId,
      }));
    if (cliRefusal) return cliRefusal;

    const { data, error } = await supabase
      .from('workspace_calendar_categories')
      .select('*')
      .eq('ws_id', wsId)
      .order('position');

    if (error) throw error;

    return NextResponse.json({ categories: data || [] });
  } catch (error) {
    console.error('Error fetching calendar categories:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  try {
    const { wsId } = await params;

    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: true,
    });
    if (!auth.ok) return auth.response;
    const { user } = auth;
    const supabase = auth.supabase;
    const memberCheck = await verifyWorkspaceMembershipType({
      wsId,
      userId: user.id,
      supabase,
    });

    if (memberCheck.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!memberCheck.ok) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { name, color } = body;

    if (!name?.trim()) {
      return NextResponse.json(
        { error: 'Category name is required' },
        { status: 400 }
      );
    }

    // Get max position for auto-increment
    const { data: maxPosData } = await supabase
      .from('workspace_calendar_categories')
      .select('position')
      .eq('ws_id', wsId)
      .order('position', { ascending: false })
      .limit(1)
      .single();

    const nextPosition = (maxPosData?.position ?? -1) + 1;

    const sbAdmin = await createAdminClient();

    const { data, error } = await sbAdmin
      .from('workspace_calendar_categories')
      .insert({
        ws_id: wsId,
        name: name.trim(),
        color: color || 'BLUE',
        position: nextPosition,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'A category with this name already exists' },
          { status: 409 }
        );
      }
      throw error;
    }

    return NextResponse.json({ category: data }, { status: 201 });
  } catch (error) {
    console.error('Error creating calendar category:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
