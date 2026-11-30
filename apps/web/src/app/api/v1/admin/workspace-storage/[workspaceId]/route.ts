import { resolveStorageByteLimit } from '@tuturuuu/storage-core/storage-quota';
import { createWorkspaceStorageSecretsMap } from '@tuturuuu/storage-core/workspace-storage-credentials';
import {
  getWorkspaceStorageProviderStatus,
  WORKSPACE_STORAGE_PROVIDER_SECRET_NAMES,
} from '@tuturuuu/storage-core/workspace-storage-provider-config';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import { connection } from 'next/server';
import { z } from 'zod';
import { requireExternalControlPlaneAccess } from '@/lib/external-projects/root-access';

const headers = { 'Cache-Control': 'no-store' };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  await connection();

  try {
    const access = await requireExternalControlPlaneAccess(request, 'storage');
    if (!access.ok) return access.response;

    const id = z.uuid().safeParse((await params).workspaceId);
    if (!id.success) {
      return Response.json(
        { error: 'Invalid workspace ID' },
        { status: 400, headers }
      );
    }

    const rows = await readWorkspaceSecretValues(
      access.admin,
      id.data,
      WORKSPACE_STORAGE_PROVIDER_SECRET_NAMES
    );
    const data = await getWorkspaceStorageProviderStatus(
      id.data,
      createWorkspaceStorageSecretsMap(rows)
    );
    const quota = await access.admin.rpc('get_workspace_storage_limit', {
      p_ws_id: id.data,
    });
    if (quota.error) throw quota.error;
    return Response.json(
      { data: { ...data, quotaBytes: resolveStorageByteLimit(quota.data) } },
      { headers }
    );
  } catch {
    console.error('Failed to read workspace storage status');
    return Response.json(
      { error: 'Failed to read workspace storage status' },
      { status: 500, headers }
    );
  }
}
