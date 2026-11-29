import { createHash, randomUUID } from 'node:crypto';
import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';

// Allow the signed R2 PUT window (15 minutes) plus time to finalize.
const intentTtlSeconds = 20 * 60;

const intentSchema = z.object({
  binding: z.string(),
  expiresAt: z.number(),
  provider: z.enum(['r2', 'supabase']),
  size: z.number().int().positive(),
});

type UploadBinding = { userId: string; wsId: string; path: string };
type UploadIntent = z.infer<typeof intentSchema>;

function bindingDigest({ userId, wsId, path }: UploadBinding) {
  return createHash('sha256')
    .update(JSON.stringify([userId, wsId, path]))
    .digest('hex');
}

function intentKey(uploadId: string) {
  return `drive:upload:intent:${uploadId}`;
}

function legacyIntentKey(binding: string) {
  return `drive:upload:legacy-intent:${binding}`;
}

async function withUploadIntentStore<T>(
  action: (
    store: NonNullable<Awaited<ReturnType<typeof getUpstashRestRedisClient>>>
  ) => Promise<T>
) {
  try {
    const store = await getUpstashRestRedisClient({ family: 'replay' });
    if (store) return await action(store);
  } catch {
    throw new WorkspaceStorageError('Upload intent store unavailable', 503);
  }
  throw new WorkspaceStorageError('Upload intent store unavailable', 503);
}

export async function issueDriveUploadIntent(
  binding: UploadBinding,
  data: Pick<UploadIntent, 'provider' | 'size'>,
  legacyEligible = false
) {
  const uploadId = randomUUID();
  const intent: UploadIntent = {
    ...data,
    binding: bindingDigest(binding),
    expiresAt: Date.now() + intentTtlSeconds * 1000,
  };
  const created = await withUploadIntentStore(async (store) => {
    const options = { ex: intentTtlSeconds, nx: true } as const;
    if ((await store.set(intentKey(uploadId), intent, options)) !== 'OK')
      return false;
    if (!legacyEligible) return true;
    return (
      (await store.set(legacyIntentKey(intent.binding), intent, options)) ===
      'OK'
    );
  });
  if (!created) {
    throw new WorkspaceStorageError('Could not issue upload intent', 503);
  }
  return uploadId;
}

export async function readLegacyDriveUploadIntent(binding: UploadBinding) {
  const digest = bindingDigest(binding);
  const raw = await withUploadIntentStore((store) =>
    store.get(legacyIntentKey(digest))
  );
  const parsed = intentSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.binding !== digest ||
    parsed.data.expiresAt <= Date.now()
  ) {
    throw new WorkspaceStorageError('Upload intent is missing or expired', 409);
  }
  return parsed.data;
}

export async function consumeDriveUploadIntent(
  uploadId: string,
  binding: UploadBinding
) {
  const raw = await withUploadIntentStore((store) =>
    store.get(intentKey(uploadId))
  );
  const parsed = intentSchema.safeParse(raw);
  const ttl = parsed.success
    ? Math.ceil((parsed.data.expiresAt - Date.now()) / 1000)
    : 0;
  if (!parsed.success || ttl <= 0) {
    throw new WorkspaceStorageError('Upload intent is missing or expired', 409);
  }
  const intent = parsed.data;
  if (intent.binding !== bindingDigest(binding)) {
    throw new WorkspaceStorageError(
      'Upload intent does not match this upload',
      403
    );
  }

  // Keep the intent so wrong-principal attempts never spend it and each
  // concurrent valid request must win the same atomic NX claim.
  const consumed = await withUploadIntentStore((store) =>
    store.set(`drive:upload:finalized:${uploadId}`, '1', { ex: ttl, nx: true })
  );
  if (intent.expiresAt <= Date.now()) {
    throw new WorkspaceStorageError('Upload intent is missing or expired', 409);
  }
  if (consumed !== 'OK') {
    throw new WorkspaceStorageError('Upload intent already consumed', 409);
  }
  return intent;
}
