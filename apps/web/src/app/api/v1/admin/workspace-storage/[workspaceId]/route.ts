import { resolveStorageByteLimit } from '@tuturuuu/storage-core/storage-quota';
import {
  getWorkspaceStorageProviderStatus,
  WORKSPACE_STORAGE_PROVIDER_SECRET_NAMES,
} from '@tuturuuu/storage-core/workspace-storage-provider-config';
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

    const { data: rows, error } = await access.admin
      .from('workspace_secrets')
      .select('name, value')
      .eq('ws_id', id.data)
      .in('name', WORKSPACE_STORAGE_PROVIDER_SECRET_NAMES)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const config = new Map<string, string>();
    for (const { name, value } of rows) {
      if (name && typeof value === 'string' && !config.has(name)) {
        config.set(name, value);
      }
    }

    const data = await getWorkspaceStorageProviderStatus(id.data, config);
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
