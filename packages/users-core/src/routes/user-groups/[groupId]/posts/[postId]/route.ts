import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { CONTACTS_EDUCATION_EXTRAS } from '../../../../../lib/education-extras';
import { withPostApprovalReset } from '../../../../../lib/post-approval-reset';
import {
  keepPostMedia,
  needsEducationExtras,
  postPatch,
  UpdatePostSchema,
} from '../../../../../lib/posts/post-write';
import { revalidateUserGroupCache } from '../../../../../lib/user-groups/revalidate';
import { getUserGroupRoutePermissions } from '../../../../../lib/user-groups/route-auth';
import { HANDED_IN, isHandedInError } from '../../../../../lib/posts/handed-in';
import {
  hasUserGroupPostInWorkspace,
  resolveUserGroupRouteWorkspaceId,
} from '../../../../../lib/user-groups/route-helpers';

interface Params {
  params: Promise<{ groupId: string; postId: string; wsId: string }>;
}

const handedIn = () =>
  NextResponse.json(
    { code: HANDED_IN, message: 'Students have handed in this homework' },
    { status: 409 }
  );

async function resolveScopedPost(
  req: Request,
  params: Params['params'],
  permission: 'delete_user_groups_posts' | 'update_user_groups_posts'
) {
  const { groupId, postId, wsId: rawWsId } = await params;
  const wsId = await resolveUserGroupRouteWorkspaceId(rawWsId, req);
  const permissions = await getUserGroupRoutePermissions(wsId, req);

  if (!permissions) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Not found' }, { status: 404 }),
    };
  }
  if (permissions.withoutPermission(permission)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          message: `Insufficient permissions to ${permission.startsWith('delete') ? 'delete' : 'update'} user group posts`,
        },
        { status: 403 }
      ),
    };
  }

  const sbAdmin = await createAdminClient();
  try {
    const exists = await hasUserGroupPostInWorkspace({
      sbAdmin,
      wsId,
      groupId,
      postId,
    });
    if (!exists) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { message: 'Post not found' },
          { status: 404 }
        ),
      };
    }
  } catch (error) {
    console.error('Error resolving user group post workspace', {
      error,
      groupId,
      postId,
      wsId,
    });
    return {
      ok: false as const,
      response: NextResponse.json(
        { message: 'Error resolving user group post workspace' },
        { status: 500 }
      ),
    };
  }

  return { groupId, ok: true as const, permissions, postId, sbAdmin, wsId };
}

export async function PUT(req: Request, { params }: Params) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsedBody = UpdatePostSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      { message: 'Invalid data', errors: parsedBody.error.issues },
      { status: 400 }
    );
  }
  const write = postPatch(parsedBody.data);
  if (!write || (!CONTACTS_EDUCATION_EXTRAS && needsEducationExtras(write))) {
    return NextResponse.json({ message: 'Invalid data' }, { status: 400 });
  }

  const scoped = await resolveScopedPost(
    req,
    params,
    'update_user_groups_posts'
  );
  if (!scoped.ok) return scoped.response;

  let changes: Awaited<ReturnType<typeof withPostApprovalReset>>;
  try {
    if (!(await keepPostMedia(scoped.sbAdmin, scoped.wsId, write.mediaIds))) {
      return NextResponse.json(
        { message: 'A file of the post is missing' },
        { status: 400 }
      );
    }
    changes = await withPostApprovalReset(
      scoped.sbAdmin,
      {
        canApprove: !scoped.permissions.withoutPermission('approve_posts'),
        postId: scoped.postId,
        wsId: scoped.wsId,
      },
      write.patch
    );
  } catch (error) {
    console.error('Error preparing a post edit', {
      error,
      postId: scoped.postId,
      wsId: scoped.wsId,
    });
    return NextResponse.json(
      { message: 'Error updating workspace user group post' },
      { status: 500 }
    );
  }

  const { data: updated, error } = await scoped.sbAdmin
    .schema('private')
    .from('user_group_posts')
    .update(changes)
    .eq('id', scoped.postId)
    .eq('group_id', scoped.groupId)
    .select('id')
    .maybeSingle();

  if (isHandedInError(error)) return handedIn();
  if (error) {
    console.error('Error updating workspace user group post', {
      error,
      groupId: scoped.groupId,
      postId: scoped.postId,
      wsId: scoped.wsId,
    });
    return NextResponse.json(
      { message: 'Error updating workspace user group post' },
      { status: 500 }
    );
  }
  if (!updated) {
    return NextResponse.json({ message: 'Post not found' }, { status: 404 });
  }

  revalidateUserGroupCache(scoped.groupId);
  return NextResponse.json({ message: 'success' });
}

export async function DELETE(req: Request, { params }: Params) {
  const scoped = await resolveScopedPost(
    req,
    params,
    'delete_user_groups_posts'
  );
  if (!scoped.ok) return scoped.response;

  const { data: deleted, error } = await scoped.sbAdmin
    .schema('private')
    .from('user_group_posts')
    .delete()
    .eq('id', scoped.postId)
    .eq('group_id', scoped.groupId)
    .select('id')
    .maybeSingle();

  if (isHandedInError(error)) return handedIn();
  if (error) {
    console.error('Error deleting workspace user group post', {
      error,
      groupId: scoped.groupId,
      postId: scoped.postId,
      wsId: scoped.wsId,
    });
    return NextResponse.json(
      { message: 'Error deleting workspace user group post' },
      { status: 500 }
    );
  }
  if (!deleted) {
    return NextResponse.json({ message: 'Post not found' }, { status: 404 });
  }

  revalidateUserGroupCache(scoped.groupId);
  return NextResponse.json({ message: 'success' });
}
