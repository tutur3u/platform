import { canAccessFinanceTransactionStoragePath } from '@tuturuuu/finance-core/storage-access';
import { validateFinalizedFinanceTransactionAttachment } from '@tuturuuu/finance-core/storage-limits';
import { isExcludedDrivePath } from '@tuturuuu/storage-core/drive-path-policy';
import { triggerWorkspaceStorageAutoExtract } from '@tuturuuu/storage-core/workspace-storage-auto-extract';
import {
  getWorkspaceStorageObjectMetadataForProvider,
  WorkspaceStorageError,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { sanitizePath } from '@tuturuuu/utils/storage-path';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  logWorkspaceStorageRouteError,
  type WorkspaceStorageRouteAuthContext,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth';
import {
  type StorageAccessAuditScope,
  withStorageAccessAudit,
} from '@/lib/storage/storage-access-audit';
import { logCliDriveAuditEvent } from '../cli-drive-audit';
import {
  isFinanceTransactionStorageNamespace,
  resolveWorkspaceDriveUploadAuth,
} from '../drive-upload-auth';
import {
  consumeDriveUploadIntent,
  readLegacyDriveUploadIntent,
} from '../drive-upload-intent';
import { recordLegacyDriveFinalize } from '../drive-upload-legacy';

const finalizeUploadSchema = z.object({
  path: z.string().min(1).max(1024),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/iu)
    .optional(),
  uploadId: z.uuid().optional(),
});

function canFinalizeUploadForPath(
  permissions: WorkspaceStorageRouteAuthContext['permissions'],
  path: string
) {
  if (!permissions) {
    return false;
  }

  if (!permissions.withoutPermission('manage_drive')) {
    return true;
  }

  if (
    path.startsWith('external-projects/') &&
    permissions.containsPermission('manage_external_projects')
  ) {
    return true;
  }

  return (
    path.startsWith('user-groups/') &&
    permissions.containsPermission('update_user_groups')
  );
}

export const POST = withStorageAccessAudit(
  {
    action: 'upload',
    route: '/api/v1/workspaces/[wsId]/storage/finalize-upload',
  },
  finalizeWorkspaceStorageUpload
);

async function finalizeWorkspaceStorageUpload(
  audit: StorageAccessAuditScope,
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  try {
    const { wsId } = await params;
    const auth = await resolveWorkspaceDriveUploadAuth(
      request,
      wsId,
      'upload_finalized'
    );
    if (!auth.ok) {
      return auth.response;
    }
    const { normalizedWsId, permissions, supabase, userId } = auth.context;
    audit.set({ actorId: userId, wsId: normalizedWsId });

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsed = finalizeUploadSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsed.error.issues },
        { status: 400 }
      );
    }

    const { uploadId } = parsed.data;
    const legacyAuth = uploadId === undefined ? auth.legacyAuth : null;
    if (!legacyAuth && uploadId === undefined) {
      return NextResponse.json(
        { message: 'Upload intent is required' },
        { status: 400 }
      );
    }

    const sanitizedPath = sanitizePath(parsed.data.path);
    if (sanitizedPath === null) {
      return NextResponse.json({ message: 'Invalid path' }, { status: 400 });
    }
    audit.set({ kind: 'object', path: sanitizedPath });
    if (
      isExcludedDrivePath(normalizedWsId, sanitizedPath) ||
      (auth.isCli && isFinanceTransactionStorageNamespace(sanitizedPath))
    ) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    const canFinalizeUpload =
      canFinalizeUploadForPath(permissions, sanitizedPath) ||
      (await canAccessFinanceTransactionStoragePath({
        access: 'write',
        normalizedWsId,
        path: sanitizedPath,
        permissions,
        supabase,
        userId,
      }));

    if (!canFinalizeUpload) {
      return NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    const binding = { userId, wsId: normalizedWsId, path: sanitizedPath };
    const sourceIp = extractIPFromRequest(request.headers);
    const intent =
      uploadId === undefined
        ? await readLegacyDriveUploadIntent(binding, sourceIp)
        : await consumeDriveUploadIntent(uploadId, binding, sourceIp);
    const object = await getWorkspaceStorageObjectMetadataForProvider(
      normalizedWsId,
      intent.provider,
      sanitizedPath
    ).catch((error: unknown) => {
      if (
        legacyAuth &&
        error instanceof WorkspaceStorageError &&
        error.status === 404
      ) {
        throw new WorkspaceStorageError('Uploaded file is missing', 409);
      }
      throw error;
    });
    if (object.size !== intent.size) {
      return NextResponse.json(
        { message: 'Uploaded file size does not match' },
        { status: 409 }
      );
    }

    const financeAttachmentValidation =
      await validateFinalizedFinanceTransactionAttachment({
        path: sanitizedPath,
        wsId: normalizedWsId,
        cleanupInvalid: !legacyAuth,
      });
    if (!financeAttachmentValidation.ok) {
      return NextResponse.json(
        { message: financeAttachmentValidation.message },
        { status: financeAttachmentValidation.status }
      );
    }

    if (legacyAuth) {
      await recordLegacyDriveFinalize(request, legacyAuth, {
        userId,
        wsId: normalizedWsId,
      });
      return NextResponse.json({ message: 'Upload finalized successfully' });
    }

    const autoExtract = await triggerWorkspaceStorageAutoExtract(
      normalizedWsId,
      {
        path: object.path,
        provider: object.provider,
        requestOrigin: new URL(request.url).origin,
      }
    );

    if (auth.isCli) {
      logCliDriveAuditEvent({
        actorId: userId,
        cliSessionId: auth.cliSessionId,
        clientSha256: parsed.data.sha256?.toLowerCase() ?? null,
        op: 'upload_finalized',
        outcome: 'allowed',
        path: object.path,
        size: object.size,
        wsId: normalizedWsId,
      });
    }

    return NextResponse.json({
      message: 'Upload finalized successfully',
      autoExtract,
      object: {
        path: object.path,
        provider: object.provider,
        size: object.size,
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceStorageError) {
      return NextResponse.json(
        {
          message:
            error.status >= 500
              ? 'Upload finalization unavailable'
              : error.message,
        },
        { status: error.status }
      );
    }
    logWorkspaceStorageRouteError('Finalize upload error:', error);
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}
