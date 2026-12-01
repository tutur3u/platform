import { createHash, randomUUID } from 'node:crypto';
import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { AbuseGuardUnavailableError } from '@tuturuuu/utils/abuse-guard/client';
import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import { configureWebIdentityAbuseGuard } from '@/lib/web-identity-abuse-guard';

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
  principal: string,
  sourceIp: string | null | undefined,
  action: (
    store: NonNullable<Awaited<ReturnType<typeof getUpstashRestRedisClient>>>
  ) => Promise<T>
) {
  const normalizedPrincipal = principal.trim();
  if (!normalizedPrincipal) {
    throw new WorkspaceStorageError('Upload intent store unavailable', 503);
  }
  try {
    configureWebIdentityAbuseGuard();
    const store = await getUpstashRestRedisClient({
      family: 'replay',
      fairness: {
        principal: normalizedPrincipal,
        source: guardSourceBucket(sourceIp),
      },
    });
    if (store) return await action(store);
  } catch (error) {
    console.error(
      '[drive-upload-intent] store unavailable',
      error instanceof AbuseGuardUnavailableError ? error.code : 'unknown'
    );
    throw new WorkspaceStorageError('Upload intent store unavailable', 503);
  }
  throw new WorkspaceStorageError('Upload intent store unavailable', 503);
}

export async function issueDriveUploadIntent(
  binding: UploadBinding,
  data: Pick<UploadIntent, 'provider' | 'size'>,
  legacyEligible = false,
  sourceIp?: string | null
) {
  const uploadId = randomUUID();
  const intent: UploadIntent = {
    ...data,
    binding: bindingDigest(binding),
    expiresAt: Date.now() + intentTtlSeconds * 1000,
  };
  const created = await withUploadIntentStore(
    binding.userId,
    sourceIp,
    async (store) => {
      const options = { ex: intentTtlSeconds, nx: true } as const;
      if ((await store.set(intentKey(uploadId), intent, options)) !== 'OK')
        return false;
      if (!legacyEligible) return true;
      return (
        (await store.set(legacyIntentKey(intent.binding), intent, options)) ===
        'OK'
      );
    }
  );
  if (!created) {
    throw new WorkspaceStorageError('Could not issue upload intent', 503);
  }
  return uploadId;
}

export async function readLegacyDriveUploadIntent(
  binding: UploadBinding,
  sourceIp?: string | null
) {
  const digest = bindingDigest(binding);
  const raw = await withUploadIntentStore(binding.userId, sourceIp, (store) =>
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
  binding: UploadBinding,
  sourceIp?: string | null
) {
  const raw = await withUploadIntentStore(binding.userId, sourceIp, (store) =>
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
  const consumed = await withUploadIntentStore(
    binding.userId,
    sourceIp,
    (store) =>
      store.set(`drive:upload:finalized:${uploadId}`, '1', {
        ex: ttl,
        nx: true,
      })
  );
  if (intent.expiresAt <= Date.now()) {
    throw new WorkspaceStorageError('Upload intent is missing or expired', 409);
  }
  if (consumed !== 'OK') {
    throw new WorkspaceStorageError('Upload intent already consumed', 409);
  }
  return intent;
}
