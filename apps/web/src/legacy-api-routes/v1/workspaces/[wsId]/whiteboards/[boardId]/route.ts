import type { Json } from '@tuturuuu/types';
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { extractWhiteboardImageFileIds } from '@/lib/whiteboards/snapshot';
import { requireWhiteboardAccess } from '../access';

async function canManageWhiteboard(
  request: Request,
  wsId: string,
  user: { id: string },
  creatorId: string | null
): Promise<boolean> {
  if (creatorId && creatorId === user.id) return true;
  const permissions = await getPermissions({ wsId, user, request });
  return Boolean(permissions?.containsPermission('manage_workspace_settings'));
}

function hasWhiteboardMetadataMutation(
  body: z.infer<typeof updateWhiteboardSchema>
): boolean {
  return (
    Object.hasOwn(body, 'title') ||
    Object.hasOwn(body, 'description') ||
    Object.hasOwn(body, 'archived_at')
  );
}

const paramsSchema = z.object({
  boardId: z.guid(),
  wsId: z.string().min(1),
});

const updateWhiteboardSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
    description: z
      .string()
      .trim()
      .max(MAX_LONG_TEXT_LENGTH)
      .nullable()
      .optional(),
    snapshot: z
      .unknown()
      .transform((value) => value as Json)
      .nullable()
      .optional(),
    archived_at: z.string().datetime().nullable().optional(),
    updated_at: z.string().datetime().optional(),
    expected_updated_at: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

const STORAGE_LIST_LIMIT = 1000;

function getWhiteboardStoragePrefix(wsId: string, boardId: string) {
  return `${wsId}/whiteboards/${boardId}/`;
}

async function listWhiteboardStoragePaths(
  sbAdmin: any,
  storagePrefix: string
): Promise<string[]> {
  const pendingPaths = [storagePrefix.slice(0, -1)];
  const filePaths: string[] = [];

  while (pendingPaths.length > 0) {
    const currentPath = pendingPaths.pop();
    if (!currentPath) {
      continue;
    }

    let offset = 0;

    while (true) {
      const { data, error } = await sbAdmin.storage
        .from('workspaces')
        .list(currentPath, {
          limit: STORAGE_LIST_LIMIT,
          offset,
          sortBy: {
            column: 'name',
            order: 'asc',
          },
        });

      if (error) {
        throw error;
      }

      const entries = data ?? [];

      for (const entry of entries) {
        if (!entry?.name) {
          continue;
        }

        const nextPath = `${currentPath}/${entry.name}`;
        if (entry.id) {
          filePaths.push(nextPath);
        } else {
          pendingPaths.push(nextPath);
        }
      }

      if (entries.length < STORAGE_LIST_LIMIT) {
        break;
      }

      offset += entries.length;
    }
  }

  return filePaths;
}

async function removeWhiteboardStoragePaths(
  sbAdmin: any,
  paths: string[]
): Promise<void> {
  if (paths.length === 0) {
    return;
  }

  const { error } = await sbAdmin.storage.from('workspaces').remove(paths);
  if (error) {
    throw error;
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ wsId: string; boardId: string }> }
) {
  try {
    const parsedParams = paramsSchema.parse(await params);
    const access = await requireWhiteboardAccess(request, parsedParams.wsId);
    if ('error' in access) return access.error;

    const { sbAdmin, wsId } = access;
    const { data, error } = await sbAdmin
      .from('workspace_whiteboards')
      .select(
        'id, title, description, snapshot, created_at, updated_at, archived_at'
      )
      .eq('ws_id', wsId)
      .eq('id', parsedParams.boardId)
      .maybeSingle();

    if (error) {
      console.error('Error fetching whiteboard:', error);
      return NextResponse.json(
        { error: 'Failed to fetch whiteboard' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Whiteboard not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ whiteboard: data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid workspace or whiteboard ID', details: error.issues },
        { status: 400 }
      );
    }

    console.error('Error in whiteboard GET route:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ wsId: string; boardId: string }> }
) {
  try {
    const parsedParams = paramsSchema.parse(await params);
    const access = await requireWhiteboardAccess(request, parsedParams.wsId);
    if ('error' in access) return access.error;

    const { sbAdmin, user, wsId } = access;
    const body = updateWhiteboardSchema.parse(await request.json());
    const storagePrefix = getWhiteboardStoragePrefix(
      wsId,
      parsedParams.boardId
    );
    let removedImagePaths: string[] = [];
    let addsImage = false;

    const { data: existingWhiteboard, error: existingWhiteboardError } =
      await sbAdmin
        .from('workspace_whiteboards')
        .select('id, creator_id, snapshot, updated_at')
        .eq('ws_id', wsId)
        .eq('id', parsedParams.boardId)
        .maybeSingle();

    if (existingWhiteboardError) {
      console.error(
        'Error loading existing whiteboard for update:',
        existingWhiteboardError
      );
      return NextResponse.json(
        { error: 'Failed to update whiteboard' },
        { status: 500 }
      );
    }

    if (!existingWhiteboard) {
      return NextResponse.json(
        { error: 'Whiteboard not found' },
        { status: 404 }
      );
    }

    if (
      hasWhiteboardMetadataMutation(body) &&
      !(await canManageWhiteboard(
        request,
        wsId,
        user,
        existingWhiteboard.creator_id
      ))
    ) {
      return NextResponse.json(
        {
          error:
            'Only the board creator or workspace managers can edit board metadata or archive status',
        },
        { status: 403 }
      );
    }

    const { expected_updated_at, ...patch } = body;
    if (Object.hasOwn(body, 'snapshot')) {
      if (!expected_updated_at)
        return NextResponse.json(
          {
            error:
              'Copy or export your changes, then reload this board before saving. Hãy sao chép hoặc xuất các thay đổi, sau đó tải lại bảng trước khi lưu.',
          },
          { status: 428 }
        );
      const previousImageFileIds = extractWhiteboardImageFileIds(
        existingWhiteboard.snapshot,
        storagePrefix
      );
      const nextImageFileIds = extractWhiteboardImageFileIds(
        body.snapshot,
        storagePrefix
      );

      addsImage = Array.from(nextImageFileIds).some(
        (path) => !previousImageFileIds.has(path)
      );
      removedImagePaths = Array.from(previousImageFileIds).filter(
        (path) => !nextImageFileIds.has(path)
      );
    }

    // Every update advances the database revision, even for two saves in one millisecond.
    const baseRevision = expected_updated_at ?? existingWhiteboard.updated_at;
    const updatedAt = new Date(
      Math.max(Date.now(), Date.parse(baseRevision) + 1)
    ).toISOString();
    const { data, error } = await sbAdmin
      .from('workspace_whiteboards')
      .update({ ...patch, updated_at: updatedAt })
      .eq('updated_at', baseRevision)
      .eq('ws_id', wsId)
      .eq('id', parsedParams.boardId)
      .select(
        'id, title, description, snapshot, created_at, updated_at, archived_at'
      )
      .maybeSingle();

    if (error) {
      console.error('Error updating whiteboard:', error);
      return NextResponse.json(
        { error: error.message || 'Failed to update whiteboard' },
        { status: 500 }
      );
    }

    if (!data) {
      // Operators can list unreferenced objects for this board after a tab reloads.
      if (addsImage)
        console.warn('Whiteboard image cleanup candidates', {
          wsId,
          boardId: parsedParams.boardId,
        });
      return NextResponse.json(
        { error: 'The whiteboard has changed' },
        { status: 409 }
      );
    }

    if (removedImagePaths.length > 0) {
      try {
        await removeWhiteboardStoragePaths(sbAdmin, removedImagePaths);
      } catch (storageError) {
        console.error(
          'Error deleting removed whiteboard images from storage:',
          storageError
        );
      }
    }

    return NextResponse.json({ whiteboard: data });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid request payload', details: error.issues },
        { status: 400 }
      );
    }

    console.error('Error in whiteboard PATCH route:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ wsId: string; boardId: string }> }
) {
  try {
    const parsedParams = paramsSchema.parse(await params);
    const access = await requireWhiteboardAccess(request, parsedParams.wsId);
    if ('error' in access) return access.error;

    const { sbAdmin, user, wsId } = access;
    const { data: existingWhiteboard, error: existingWhiteboardError } =
      await sbAdmin
        .from('workspace_whiteboards')
        .select('id, creator_id')
        .eq('ws_id', wsId)
        .eq('id', parsedParams.boardId)
        .maybeSingle();

    if (existingWhiteboardError) {
      console.error(
        'Error loading whiteboard for deletion:',
        existingWhiteboardError
      );
      return NextResponse.json(
        { error: 'Failed to delete whiteboard' },
        { status: 500 }
      );
    }

    if (!existingWhiteboard) {
      return NextResponse.json(
        { error: 'Whiteboard not found' },
        { status: 404 }
      );
    }

    if (
      !(await canManageWhiteboard(
        request,
        wsId,
        user,
        existingWhiteboard.creator_id
      ))
    ) {
      return NextResponse.json(
        { error: 'Only the board creator or workspace managers can delete it' },
        { status: 403 }
      );
    }

    const storagePrefix = getWhiteboardStoragePrefix(
      wsId,
      parsedParams.boardId
    );

    try {
      const storagePaths = await listWhiteboardStoragePaths(
        sbAdmin,
        storagePrefix
      );
      await removeWhiteboardStoragePaths(sbAdmin, storagePaths);
    } catch (storageError) {
      console.error('Error deleting whiteboard storage objects:', storageError);
      return NextResponse.json(
        { error: 'Failed to delete whiteboard assets' },
        { status: 500 }
      );
    }

    const { data, error } = await sbAdmin
      .from('workspace_whiteboards')
      .delete()
      .eq('ws_id', wsId)
      .eq('id', parsedParams.boardId)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('Error deleting whiteboard:', error);
      return NextResponse.json(
        { error: error.message || 'Failed to delete whiteboard' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Whiteboard not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid workspace or whiteboard ID', details: error.issues },
        { status: 400 }
      );
    }

    console.error('Error in whiteboard DELETE route:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
