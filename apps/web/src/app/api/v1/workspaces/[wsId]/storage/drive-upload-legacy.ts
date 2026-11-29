import { createHash } from 'node:crypto';
import { hasVerifiedMobileClientCredential } from '@/lib/auth/mobile-client-credential';
import { getRedisClient } from '@/lib/rate-limit';

const counterRetentionMs = 30 * 24 * 60 * 60 * 1000;

export type LegacyFinalizeAuth = 'web-cookie' | 'supabase-bearer';

export async function recordLegacyDriveFinalize(
  request: Request,
  auth: LegacyFinalizeAuth,
  { wsId, userId }: { wsId: string; userId: string }
) {
  const clientKind =
    auth === 'supabase-bearer' &&
    hasVerifiedMobileClientCredential(request, userId)
      ? 'mobile-verified'
      : auth;
  const day = new Date().toISOString().slice(0, 10);
  let dailyCount: number | null = null;
  try {
    const store = await getRedisClient();
    if (store) {
      const result = await store.incrRateWindow(
        `drive:legacy-finalize:${day}:${clientKind}`,
        counterRetentionMs
      );
      dailyCount = result.n;
    }
  } catch {
    // The event stream remains a countable record if the counter is unavailable.
  }

  console.warn('drive.legacy_upload_finalize', {
    route: '/api/v1/workspaces/[wsId]/storage/finalize-upload',
    wsId,
    authType: auth,
    userHash: createHash('sha256').update(userId).digest('hex'),
    clientKind,
    day,
    dailyCount,
  });
}
