import 'server-only';

import { GetObjectCommand } from '@aws-sdk/client-s3';
import { createDynamicAdminClient } from '@tuturuuu/supabase/next/server';
import { encodeStoragePath } from '@tuturuuu/utils/storage-path';
import { WorkspaceStorageError } from './storage-download-error';
import { WORKSPACE_STORAGE_PROVIDER_R2 } from './workspace-storage-config';
import { buildWorkspaceStorageKey } from './workspace-storage-keys';
import { assertWorkspaceStoragePathAllowed } from './workspace-storage-path-access';
import { resolveWorkspaceStorageConfig } from './workspace-storage-provider-config';
import { createR2Client } from './workspace-storage-r2-read';

const TIMEOUT_MS = 30_000;

/** The first bytes of a stored file, without reading the rest of it. */
export async function readWorkspaceStorageObjectHead(
  wsId: string,
  path: string,
  length: number
): Promise<Uint8Array> {
  assertWorkspaceStoragePathAllowed(wsId, path);
  const config = await resolveWorkspaceStorageConfig(wsId);
  const key = buildWorkspaceStorageKey(wsId, path);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  if (config.provider === WORKSPACE_STORAGE_PROVIDER_R2) {
    const { Body } = await createR2Client(config).send(
      new GetObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Range: `bytes=0-${length - 1}`,
      }),
      { abortSignal: signal }
    );
    if (!Body) throw new WorkspaceStorageError('File not found', 404);
    return (await Body.transformToByteArray()).slice(0, length);
  }
  const supabase = await createDynamicAdminClient();
  const { data, error } = await supabase.storage
    .from('workspaces')
    .download(encodeStoragePath(key), undefined, { cache: 'no-store', signal })
    .asStream();
  if (error || !data) throw new WorkspaceStorageError('File not found', 404);
  const reader = data.getReader();
  const head = new Uint8Array(length);
  let size = 0;
  while (size < length) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, length - size);
    head.set(part, size);
    size += part.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return head.slice(0, size);
}
