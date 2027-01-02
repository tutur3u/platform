import { getFreeMemberPlaces } from '@tuturuuu/payment-core/free-member-limit';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  getPermissions,
  verifyHasSecrets,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { CURRENT_USER_APP_SESSION_AUTH } from '../../../../users/me/session-auth';

export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { user }, { wsId }) => {
    try {
      const permissions = await getPermissions({ user, wsId });

      if (!permissions) {
        return NextResponse.json(
          { message: 'Workspace access denied' },
          { status: 403 }
        );
      }

      const canReadMemberSettings =
        permissions.containsPermission('manage_workspace_members') ||
        permissions.containsPermission('manage_workspace_roles');

      if (!canReadMemberSettings) {
        return NextResponse.json(
          { message: 'Workspace member settings access denied' },
          { status: 403 }
        );
      }

      const disableInvite = await verifyHasSecrets(wsId, ['DISABLE_INVITE']);

      const freeMemberPlaces = permissions.containsPermission(
        'manage_workspace_members'
      )
        ? await getFreeMemberPlaces(
            (await createAdminClient({
              noCookie: true,
            })) as TypedSupabaseClient,
            permissions.wsId
          )
        : null;

      return NextResponse.json({
        disableInvite,
        ...(freeMemberPlaces ? { freeMemberPlaces } : {}),
      });
    } catch (error) {
      console.error('Error loading workspace member settings:', error);
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  {
    allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH,
    cache: { maxAge: 30, swr: 30 },
  }
);
