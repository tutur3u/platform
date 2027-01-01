import {
  createAdminClient,
  createDynamicAdminClient,
} from '@tuturuuu/supabase/next/server';
import { sanitizePathStrict } from '@tuturuuu/utils/storage-path';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';

const DeleteBackgroundSchema = z.object({
  path: z.string().min(1),
});

interface RouteParams {
  wsId: string;
}

export const DELETE = withSessionAuth(
  async (
    req,
    { user, supabase },
    params: RouteParams | Promise<RouteParams>
  ) => {
    const { wsId } = await params;
    const normalizedWsId = await normalizeWorkspaceId(wsId);

    const membership = await verifyWorkspaceMembershipType({
      wsId: normalizedWsId,
      userId: user.id,
      supabase: supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    try {
      const body = await req.json();
      const { path } = DeleteBackgroundSchema.parse(body);

      if (
        sanitizePathStrict(path) !== path ||
        !path.startsWith(`${normalizedWsId}/template-backgrounds/`) ||
        path.endsWith('/')
      ) {
        return NextResponse.json(
          { error: 'Invalid background path' },
          { status: 400 }
        );
      }

      const sbAdmin = await createAdminClient();
      // A template is saved without its old image before the image is removed.
      const { data: template, error: templateError } = await sbAdmin
        .from('board_templates')
        .select('id')
        .eq('ws_id', normalizedWsId)
        .eq('background_path', path)
        .limit(1)
        .maybeSingle();

      if (templateError) {
        return NextResponse.json(
          { error: 'Failed to check background image' },
          { status: 500 }
        );
      }

      if (template) {
        return NextResponse.json(
          { error: 'Background image is used by a template' },
          { status: 409 }
        );
      }

      const adminClient = await createDynamicAdminClient();
      const { error } = await adminClient.storage
        .from('workspaces')
        .remove([path]);

      if (error) {
        return NextResponse.json(
          { error: 'Failed to delete background image' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { error: 'Invalid request data', details: error.issues },
          { status: 400 }
        );
      }

      console.error('Unexpected error deleting template background:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { rateLimit: { windowMs: 60000, maxRequests: 30 } }
);
