import { isExcludedDrivePath } from '@tuturuuu/storage-core/drive-path-policy';
import {
  getWorkspaceStorageObjectMetadataForProvider,
  resolveWorkspaceStorageProvider,
  WorkspaceStorageError,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import { MAX_MEDIUM_TEXT_LENGTH } from '@tuturuuu/utils/constants';
import { sanitizePath } from '@tuturuuu/utils/storage-path';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { logWorkspaceStorageRouteError } from '@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth';
import {
  type StorageAccessAuditScope,
  withStorageAccessAudit,
} from '@/lib/storage/storage-access-audit';
import { logCliDriveAuditEvent } from '../cli-drive-audit';
import { resolveWorkspaceDriveReadAuth } from '../cli-drive-session-auth';
import { isFinanceTransactionStorageNamespace } from '../drive-upload-auth';

const statQuerySchema = z.object({
  path: z.string().min(1).max(MAX_MEDIUM_TEXT_LENGTH),
});

export const GET = withStorageAccessAudit(
  { action: 'list', route: '/api/v1/workspaces/[wsId]/storage/stat' },
  statWorkspaceStorage
);

async function statWorkspaceStorage(
  audit: StorageAccessAuditScope,
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  await connection();
  try {
    const { wsId } = await params;
    const auth = await resolveWorkspaceDriveReadAuth(request, wsId, {
      requiredOperation: 'stat',
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { normalizedWsId, permissions, userId } = auth.context;
    audit.set({ actorId: userId, wsId: normalizedWsId });

    const { searchParams } = new URL(request.url);
    const parsed = statQuerySchema.safeParse({
      path: searchParams.get('path') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid query params', errors: parsed.error.issues },
        { status: 400 }
      );
    }

    const sanitizedPath = sanitizePath(parsed.data.path);
    if (!sanitizedPath) {
      return NextResponse.json({ message: 'Invalid path' }, { status: 400 });
    }

    audit.set({ kind: 'object', path: sanitizedPath });

    if (
      isExcludedDrivePath(normalizedWsId, sanitizedPath) ||
      (auth.isCli && isFinanceTransactionStorageNamespace(sanitizedPath))
    ) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    const canReadDrive =
      !permissions.withoutPermission('manage_drive') ||
      (!auth.isCli && !permissions.withoutPermission('view_drive'));
    if (!canReadDrive) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    const { provider } = await resolveWorkspaceStorageProvider(normalizedWsId);
    const metadata = await getWorkspaceStorageObjectMetadataForProvider(
      normalizedWsId,
      provider,
      sanitizedPath
    );

    if (auth.isCli) {
      logCliDriveAuditEvent({
        actorId: userId,
        cliSessionId: auth.cliSessionId,
        op: 'stat',
        outcome: 'allowed',
        path: metadata.path,
        size: metadata.size,
        wsId: normalizedWsId,
      });
    }

    const response = NextResponse.json({
      data: {
        contentType: metadata.contentType ?? null,
        path: metadata.path,
        provider: metadata.provider,
        size: metadata.size,
        updatedAt: metadata.updatedAt ?? null,
      },
    });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    if (error instanceof WorkspaceStorageError) {
      return NextResponse.json(
        { message: error.message },
        { status: error.status }
      );
    }

    logWorkspaceStorageRouteError(
      'Unexpected workspace storage stat error:',
      error
    );
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}
