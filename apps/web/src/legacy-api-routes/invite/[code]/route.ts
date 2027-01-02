import { createPolarClient } from '@tuturuuu/payment/polar/server';
import {
  assignSeatToMember,
  revokeSeatFromMember,
} from '@tuturuuu/payment-core/polar-seat-helper';
import { isFreeMemberLimitError } from '@tuturuuu/payment-core/free-member-limit';
import { enforceSeatLimit } from '@tuturuuu/payment-core/seat-limits';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { resolveWorkspaceBrandingUrlsForNext } from '@/lib/workspace-branding-image-url';
import { memberTypeFromInviteStatsRow } from '@/lib/workspace-invite-links';
import { workspaceFullResponse } from '@/lib/workspace-invitations/finalize-membership';

interface Params {
  params: Promise<{
    code: string;
  }>;
}

// GET - Validate invite code and return workspace information
export async function GET(_: Request, { params }: Params) {
  try {
    const sbAdmin = await createAdminClient();
    const { code } = await params;

    if (!code) {
      return NextResponse.json(
        { errorCode: 'INVITE_CODE_REQUIRED' },
        { status: 400 }
      );
    }

    // Fetch invite link with stats
    const { data: inviteLink, error } = await sbAdmin
      .from('workspace_invite_links_with_stats')
      .select(
        `
        *,
        workspaces:ws_id (
          id,
          name,
          avatar_url,
          logo_url
        )
      `
      )
      .eq('code', code)
      .single();

    if (error || !inviteLink) {
      return NextResponse.json(
        { errorCode: 'INVITE_INVALID_OR_EXPIRED' },
        { status: 404 }
      );
    }

    // Check if the link is expired
    if (inviteLink.is_expired) {
      return NextResponse.json(
        { errorCode: 'INVITE_EXPIRED' },
        { status: 410 }
      );
    }

    // Check if the link has reached max uses
    if (inviteLink.is_full) {
      return NextResponse.json(
        { errorCode: 'INVITE_MAX_USES_REACHED' },
        { status: 410 }
      );
    }

    if (!inviteLink.ws_id) {
      return NextResponse.json(
        { errorCode: 'INVITE_INVALID_WORKSPACE' },
        { status: 500 }
      );
    }

    // Block invites to personal workspaces
    const { data: wsData } = await sbAdmin
      .from('workspaces')
      .select('personal')
      .eq('id', inviteLink.ws_id as string)
      .single();

    if (wsData?.personal) {
      return NextResponse.json(
        { errorCode: 'INVITE_PERSONAL_WORKSPACE' },
        { status: 403 }
      );
    }

    // Get member count for the workspace
    const { count: memberCount } = await sbAdmin
      .from('workspace_members')
      .select('*', { count: 'exact', head: true })
      .eq('ws_id', inviteLink.ws_id as string);

    // Check seat availability for the workspace
    const seatCheck = await enforceSeatLimit(
      sbAdmin,
      inviteLink.ws_id as string,
      memberTypeFromInviteStatsRow(
        inviteLink as unknown as Record<string, unknown>
      )
    );

    const wsRawValue = inviteLink.workspaces as
      | {
          id: string;
          name: string;
          avatar_url?: string | null;
          logo_url?: string | null;
        }
      | {
          id: string;
          name: string;
          avatar_url?: string | null;
          logo_url?: string | null;
        }[]
      | null;

    const wsRaw = Array.isArray(wsRawValue)
      ? (wsRawValue[0] ?? null)
      : wsRawValue;

    let workspacePayload = wsRaw;
    if (wsRaw) {
      const branding = await resolveWorkspaceBrandingUrlsForNext(sbAdmin, {
        id: wsRaw.id,
        logo_url: wsRaw.logo_url,
        avatar_url: wsRaw.avatar_url,
      });
      workspacePayload = { ...wsRaw, ...branding };
    }

    return NextResponse.json(
      {
        workspace: workspacePayload,
        memberCount: memberCount || 0,
        // Anyone holding the code can read this: no seat counts or pricing.
        seatLimitReached: !seatCheck.allowed,
        ...(!seatCheck.allowed && seatCheck.freePlaces
          ? { freePlanFull: true }
          : {}),
        memberType: memberTypeFromInviteStatsRow(
          inviteLink as unknown as Record<string, unknown>
        ),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error:', error);
    return NextResponse.json({ errorCode: 'INTERNAL_ERROR' }, { status: 500 });
  }
}

// POST - Join workspace using invite code
export async function POST(_: Request, { params }: Params) {
  try {
    const supabase = await createClient();
    const sbAdmin = await createAdminClient();
    const { code } = await params;

    const { user } = await resolveAuthenticatedSessionUser(supabase);

    if (!user?.id) {
      return NextResponse.json({ errorCode: 'UNAUTHORIZED' }, { status: 401 });
    }

    if (!code) {
      return NextResponse.json(
        { errorCode: 'INVITE_CODE_REQUIRED' },
        { status: 400 }
      );
    }

    // Fetch invite link with current usage stats
    const { data: inviteLink, error: fetchError } = await sbAdmin
      .from('workspace_invite_links_with_stats')
      .select('*')
      .eq('code', code)
      .single();

    if (fetchError || !inviteLink) {
      return NextResponse.json(
        { errorCode: 'INVITE_INVALID_OR_EXPIRED' },
        { status: 404 }
      );
    }

    // Check if the link is expired (safe to check before insert)
    if (inviteLink.is_expired) {
      return NextResponse.json(
        { errorCode: 'INVITE_EXPIRED' },
        { status: 410 }
      );
    }

    if (!inviteLink.ws_id) {
      return NextResponse.json(
        { errorCode: 'INVITE_INVALID_WORKSPACE' },
        { status: 500 }
      );
    }

    // Block joining personal workspaces
    const { data: wsPostData } = await sbAdmin
      .from('workspaces')
      .select('personal')
      .eq('id', inviteLink.ws_id as string)
      .single();

    if (wsPostData?.personal) {
      return NextResponse.json(
        { errorCode: 'INVITE_PERSONAL_WORKSPACE' },
        { status: 403 }
      );
    }

    // Check seat limit BEFORE adding member
    const wsId = inviteLink.ws_id as string;
    const memberTypeForRow = memberTypeFromInviteStatsRow(
      inviteLink as unknown as Record<string, unknown>
    );
    const seatCheck = await enforceSeatLimit(sbAdmin, wsId, memberTypeForRow);
    if (!seatCheck.allowed && seatCheck.freePlaces) {
      return workspaceFullResponse(seatCheck.message);
    }
    if (!seatCheck.allowed) {
      return NextResponse.json(
        {
          errorCode: 'SEAT_LIMIT_REACHED',
          message: 'This workspace has no free seats.',
        },
        { status: 403 }
      );
    }

    // Assign Polar seat BEFORE adding member (if seat-based subscription)
    const polar = createPolarClient();
    const seatAssignment = await assignSeatToMember(
      polar,
      sbAdmin,
      wsId,
      user.id
    );
    if (seatAssignment.required && !seatAssignment.success) {
      return NextResponse.json(
        {
          errorCode: 'POLAR_SEAT_ASSIGNMENT_FAILED',
          // The provider's error text stays in the server log.
          message: 'A seat could not be assigned.',
        },
        { status: 403 }
      );
    }

    // Add user to workspace first - this will fail if they're already a member (unique constraint)
    // ws_id is already validated above to exist
    const { error: memberError } = await sbAdmin
      .from('workspace_members')
      .insert({
        ws_id: wsId,
        user_id: user.id,
        type: memberTypeForRow,
      });

    if (memberError) {
      // Rollback: revoke the Polar seat if it was assigned
      if (seatAssignment.required && seatAssignment.success) {
        await revokeSeatFromMember(polar, sbAdmin, wsId, user.id);
      }

      // Check if it's a duplicate key violation (user already a member)
      if (memberError.code === '23505') {
        return NextResponse.json(
          { errorCode: 'ALREADY_MEMBER' },
          { status: 409 }
        );
      }

      if (isFreeMemberLimitError(memberError)) return workspaceFullResponse();

      console.error('Failed to add member to workspace:', memberError);
      return NextResponse.json({ errorCode: 'JOIN_FAILED' }, { status: 500 });
    }

    // After successful insert, verify the link hasn't exceeded max_uses
    // This prevents race conditions where multiple users join simultaneously
    const { data: updatedLink } = await sbAdmin
      .from('workspace_invite_links_with_stats')
      .select('current_uses, max_uses, is_full')
      .eq('id', inviteLink.id ?? '')
      .single();

    // If the link is now full and we exceeded the limit, rollback by removing the member
    if (
      updatedLink &&
      inviteLink.max_uses &&
      updatedLink.current_uses !== null &&
      updatedLink.current_uses > inviteLink.max_uses
    ) {
      // Also revoke the Polar seat if it was assigned
      if (seatAssignment.required && seatAssignment.success) {
        await revokeSeatFromMember(polar, sbAdmin, wsId, user.id);
      }

      // Rollback: remove the member we just added
      await sbAdmin
        .from('workspace_members')
        .delete()
        .eq('ws_id', inviteLink.ws_id as string)
        .eq('user_id', user.id);

      return NextResponse.json(
        { errorCode: 'INVITE_MAX_USES_REACHED' },
        { status: 410 }
      );
    }

    // Record the invite link usage (ws_id is already validated above to exist)
    const { error: usageError } = await sbAdmin
      .from('workspace_invite_link_uses')
      .insert({
        invite_link_id: inviteLink.id ?? '',
        user_id: user.id,
        ws_id: inviteLink.ws_id as string,
      });

    if (usageError) {
      console.error('Failed to record invite link usage:', usageError);
      // Don't fail the request if we can't record usage - user is already added
    }

    // Fetch workspace details to return
    const { data: workspace } = await supabase
      .from('workspaces')
      .select('id, name, avatar_url')
      .eq('id', inviteLink.ws_id as string)
      .single();

    let workspacePayload = workspace;
    if (workspace) {
      const branding = await resolveWorkspaceBrandingUrlsForNext(sbAdmin, {
        id: workspace.id,
        avatar_url: workspace.avatar_url,
        logo_url: null,
      });
      workspacePayload = {
        ...workspace,
        avatar_url: branding.avatar_url,
      };
    }

    return NextResponse.json(
      {
        message: 'Successfully joined workspace',
        workspace: workspacePayload,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error:', error);
    return NextResponse.json({ errorCode: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
