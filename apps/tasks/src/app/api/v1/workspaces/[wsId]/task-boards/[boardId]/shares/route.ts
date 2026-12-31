import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  normalizeTaskBoardShareEmail,
  resolveTaskBoardAccess,
  type TaskBoardGuestPermission,
} from '@tuturuuu/tasks-api/server/board-access';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const paramsSchema = z.object({
  wsId: z.string().min(1),
  boardId: z.guid(),
});

const createShareSchema = z.object({
  email: z.email(),
  permission: z.enum(['view', 'edit']).default('view'),
});

const updateShareSchema = z.object({
  shareId: z.guid(),
  permission: z.enum(['view', 'edit']),
});

type ShareRow = {
  created_at?: string | null;
  id: string;
  permission: TaskBoardGuestPermission;
  shared_with_email?: string | null;
  shared_with_user_id?: string | null;
  users?: {
    avatar_url?: string | null;
    display_name?: string | null;
    handle?: string | null;
    id?: string | null;
  } | null;
};

type ExistingShareRow = {
  id: string;
};

type BoardShareManagerResult =
  | {
      boardId: string;
      isMember: boolean;
      sbAdmin: TypedSupabaseClient;
      wsId: string;
    }
  | {
      error: NextResponse;
    };

type BoardShareManager = Extract<BoardShareManagerResult, { boardId: string }>;

const BOARD_SHARE_SELECT =
  'id, shared_with_user_id, shared_with_email, permission, created_at, users:shared_with_user_id(id, display_name, handle, avatar_url)';

async function findExistingBoardShare(
  manager: BoardShareManager,
  column: 'shared_with_user_id' | 'shared_with_email',
  value: string
) {
  const { data, error } = await (manager.sbAdmin as any)
    .from('task_board_shares')
    .select('id')
    .eq('board_id', manager.boardId)
    .eq(column, value)
    .limit(1);

  if (error) return { data: null, error };

  return {
    data: ((data ?? []) as ExistingShareRow[])[0] ?? null,
    error: null,
  };
}

async function requireBoardShareManager({
  boardId,
  rawWsId,
  requiredPermission,
  requireMember = false,
  supabase,
  user,
}: {
  boardId: string;
  rawWsId: string;
  /**
   * Reading who a board is shared with is a member-level question, the same as
   * listing its members. Only changing the sharing needs manage rights.
   */
  requiredPermission: TaskBoardGuestPermission;
  /**
   * Adding, changing or removing a share changes who can open the board, so it
   * is restricted to workspace members. A guest share, even with edit, never
   * grants it.
   */
  requireMember?: boolean;
  supabase: TypedSupabaseClient;
  user: { id: string };
}): Promise<BoardShareManagerResult> {
  // Same resolution path as every other board route. The workspace comes from
  // the board via sbAdmin rather than from the request, so a `personal` alias
  // that does not resolve for this user cannot throw the request away, and the
  // membership lookup no longer depends on the session client having Supabase
  // auth — which it does not in a satellite app.
  const wsId = await normalizeWorkspaceId(rawWsId, supabase).catch(
    () => rawWsId
  );
  const sbAdmin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const access = await resolveTaskBoardAccess({
    boardId,
    requiredPermission,
    sbAdmin,
    supabase,
    user: user as never,
    wsId,
  });

  if ('error' in access) return access;
  if (requireMember && access.access.mode !== 'member') {
    return {
      error: NextResponse.json(
        { error: 'Workspace membership required' },
        { status: 403 }
      ),
    };
  }

  return {
    boardId: access.boardId,
    isMember: access.access.mode === 'member',
    sbAdmin,
    wsId: access.wsId,
  } as const;
}

/**
 * The accounts among `userIds` that are members of the board's workspace.
 * Recipients are addressable by account only when they share the workspace;
 * a failed lookup counts as not a member.
 */
async function loadWorkspaceMemberIds(
  manager: BoardShareManager,
  userIds: Array<string | null | undefined>
) {
  const candidates = [
    ...new Set(userIds.filter((id): id is string => Boolean(id))),
  ];
  const checks = await Promise.all(
    candidates.map(async (userId) => {
      const membership = await verifyWorkspaceMembershipType({
        wsId: manager.wsId,
        userId,
        supabase: manager.sbAdmin,
      });
      return membership.ok ? userId : null;
    })
  );
  return new Set(checks.filter((id): id is string => id !== null));
}

/**
 * Only a workspace member's account id and profile are ever returned. Any
 * other share, including a stored row that holds another account's id, is
 * shown by its email address alone.
 */
function serializeShare(row: ShareRow, memberIds: ReadonlySet<string>) {
  const addressable =
    !!row.shared_with_user_id && memberIds.has(row.shared_with_user_id);
  return {
    id: row.id,
    email: row.shared_with_email ?? null,
    user_id: addressable ? (row.shared_with_user_id ?? null) : null,
    permission: row.permission,
    created_at: row.created_at ?? null,
    user:
      addressable && row.users
        ? {
            id: row.users.id ?? row.shared_with_user_id ?? null,
            display_name: row.users.display_name ?? null,
            handle: row.users.handle ?? null,
            avatar_url: row.users.avatar_url ?? null,
          }
        : null,
  };
}

function isOwnShare(row: ShareRow, user: { email?: string; id: string }) {
  if (row.shared_with_user_id) return row.shared_with_user_id === user.id;
  const email = normalizeTaskBoardShareEmail(user.email);
  return !!email && row.shared_with_email === email;
}

export const GET = withSessionAuth<{ wsId: string; boardId: string }>(
  async (_request, { supabase, user }, rawParams) => {
    try {
      const params = paramsSchema.parse(rawParams);
      const manager = await requireBoardShareManager({
        boardId: params.boardId,
        requiredPermission: 'view',
        rawWsId: params.wsId,
        supabase,
        user,
      });
      if ('error' in manager) return manager.error;

      const { data, error } = await (manager.sbAdmin as any)
        .from('task_board_shares')
        .select(BOARD_SHARE_SELECT)
        .eq('board_id', manager.boardId)
        .order('created_at', { ascending: false });

      if (error) {
        return NextResponse.json(
          { error: 'Failed to load board shares' },
          { status: 500 }
        );
      }

      const rows = (data ?? []) as ShareRow[];
      const memberIds = await loadWorkspaceMemberIds(
        manager,
        rows.map((row) => row.shared_with_user_id)
      );

      return NextResponse.json({
        shares: rows.map((row) => {
          const share = serializeShare(row, memberIds);
          // A guest sees that others have access, but only their own address.
          return manager.isMember || isOwnShare(row, user)
            ? share
            : { ...share, email: null };
        }),
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { error: 'Invalid workspace or board ID' },
          { status: 400 }
        );
      }

      console.error('Error loading task board shares:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);

export const POST = withSessionAuth<{ wsId: string; boardId: string }>(
  async (request, { supabase, user }, rawParams) => {
    try {
      const params = paramsSchema.parse(rawParams);
      const manager = await requireBoardShareManager({
        boardId: params.boardId,
        requiredPermission: 'edit',
        requireMember: true,
        rawWsId: params.wsId,
        supabase,
        user,
      });
      if ('error' in manager) return manager.error;

      const body = createShareSchema.parse(await request.json());
      const email = normalizeTaskBoardShareEmail(body.email);
      if (!email) {
        return NextResponse.json(
          { error: 'Invalid recipient email' },
          { status: 400 }
        );
      }

      // An address binds to an account only for a workspace member. Anyone
      // else becomes an email invite, so the response never reveals whether
      // the address belongs to an account.
      const { data: targetUser } = await manager.sbAdmin
        .from('user_private_details')
        .select('user_id')
        .eq('email', email)
        .maybeSingle();
      const matchedUserId =
        (targetUser as { user_id?: string | null } | null)?.user_id ?? null;
      const memberIds = await loadWorkspaceMemberIds(manager, [matchedUserId]);
      const targetUserId =
        matchedUserId && memberIds.has(matchedUserId) ? matchedUserId : null;

      const existingByUser = targetUserId
        ? await findExistingBoardShare(
            manager,
            'shared_with_user_id',
            targetUserId
          )
        : { data: null, error: null };

      if (existingByUser.error) {
        return NextResponse.json(
          { error: 'Failed to check existing board share' },
          { status: 500 }
        );
      }

      const existingByEmail = await findExistingBoardShare(
        manager,
        'shared_with_email',
        email
      );

      if (existingByEmail.error) {
        return NextResponse.json(
          { error: 'Failed to check existing board share' },
          { status: 500 }
        );
      }

      const existingShareId =
        existingByUser.data?.id ?? existingByEmail.data?.id ?? null;

      const payload = {
        board_id: manager.boardId,
        permission: body.permission,
        shared_by_user_id: user.id,
        shared_with_email: email,
        shared_with_user_id: targetUserId,
      };

      const query = existingShareId
        ? (manager.sbAdmin as any)
            .from('task_board_shares')
            .update(payload)
            .eq('id', existingShareId)
        : (manager.sbAdmin as any).from('task_board_shares').insert(payload);

      const { data, error } = await query
        .select(BOARD_SHARE_SELECT)
        .maybeSingle();

      if (error || !data) {
        return NextResponse.json(
          { error: 'Failed to save board share' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        share: serializeShare(data as ShareRow, memberIds),
      });
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        return NextResponse.json(
          { error: 'Invalid request payload' },
          { status: 400 }
        );
      }

      console.error('Error saving task board share:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);

export const PATCH = withSessionAuth<{ wsId: string; boardId: string }>(
  async (request, { supabase, user }, rawParams) => {
    try {
      const params = paramsSchema.parse(rawParams);
      const manager = await requireBoardShareManager({
        boardId: params.boardId,
        requiredPermission: 'edit',
        requireMember: true,
        rawWsId: params.wsId,
        supabase,
        user,
      });
      if ('error' in manager) return manager.error;

      const body = updateShareSchema.parse(await request.json());
      const { data, error } = await (manager.sbAdmin as any)
        .from('task_board_shares')
        .update({ permission: body.permission })
        .eq('id', body.shareId)
        .eq('board_id', manager.boardId)
        .select(BOARD_SHARE_SELECT)
        .maybeSingle();

      if (error) {
        return NextResponse.json(
          { error: 'Failed to update board share' },
          { status: 500 }
        );
      }

      if (!data) {
        return NextResponse.json({ error: 'Share not found' }, { status: 404 });
      }

      const row = data as ShareRow;
      const memberIds = await loadWorkspaceMemberIds(manager, [
        row.shared_with_user_id,
      ]);

      return NextResponse.json({ share: serializeShare(row, memberIds) });
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        return NextResponse.json(
          { error: 'Invalid request payload' },
          { status: 400 }
        );
      }

      console.error('Error updating task board share:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);

export const DELETE = withSessionAuth<{ wsId: string; boardId: string }>(
  async (request: NextRequest, { supabase, user }, rawParams) => {
    try {
      const params = paramsSchema.parse(rawParams);
      const manager = await requireBoardShareManager({
        boardId: params.boardId,
        requiredPermission: 'edit',
        requireMember: true,
        rawWsId: params.wsId,
        supabase,
        user,
      });
      if ('error' in manager) return manager.error;

      const shareId = request.nextUrl.searchParams.get('shareId');
      const parsedShareId = z.guid().safeParse(shareId);
      if (!parsedShareId.success) {
        return NextResponse.json(
          { error: 'Invalid share ID' },
          { status: 400 }
        );
      }

      const { error } = await (manager.sbAdmin as any)
        .from('task_board_shares')
        .delete()
        .eq('id', parsedShareId.data)
        .eq('board_id', manager.boardId);

      if (error) {
        return NextResponse.json(
          { error: 'Failed to remove board share' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { error: 'Invalid workspace or board ID' },
          { status: 400 }
        );
      }

      console.error('Error removing task board share:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);
