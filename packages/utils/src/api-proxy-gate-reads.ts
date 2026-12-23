import { createGuardRedisView } from './abuse-guard/redis-view';
import { selectAbuseGuard } from './abuse-guard/select';
import { isCloudflareIp } from './abuse-protection/cloudflare-ip-ranges';
import { REDIS_KEYS } from './abuse-protection/constants';
import {
  EDGE_ABUSE_PROTECTION_CONTROLS_REDIS_KEY as SWITCHES_KEY,
  readEdgeAbuseProtectionControls,
} from './abuse-protection/edge';
import { buildTrustCacheKey } from './abuse-protection/edge-trust';

/** Reads all keys with one guard call, or returns null when it cannot. */
async function readTogether(keys: string[]) {
  try {
    const selection = selectAbuseGuard('proxy', undefined, {
      uncounted: true,
    });
    if (selection.kind !== 'durable-object') return null;
    const values = await createGuardRedisView(selection.client).mget(...keys);
    return new Map(keys.map((key, index) => [key, values[index]]));
  } catch {
    return null;
  }
}

/**
 * Reads the protection switches. When they are not cached, the stored block
 * and trust values come with them in one guard call instead of two more. If
 * that call fails, nothing of it is used: every value is looked up on its own.
 * A stored value that is `undefined` was not read here; `null` means the store
 * has none.
 */
export async function readGateValues(
  blockSubject: string,
  trustKeys: string[] | null
) {
  const blockKey =
    blockSubject === 'unknown' || isCloudflareIp(blockSubject)
      ? null
      : REDIS_KEYS.IP_BLOCKED(blockSubject);
  let storedBlock: unknown;
  let storedTrust: unknown[] | undefined;

  const controls = await readEdgeAbuseProtectionControls({
    readStored: async () => {
      const cacheKeys = trustKeys?.map(buildTrustCacheKey) ?? [];
      const values = await readTogether([
        SWITCHES_KEY,
        ...(blockKey ? [blockKey] : []),
        ...cacheKeys,
      ]);
      if (!values) return null;
      if (blockKey) storedBlock = values.get(blockKey);
      storedTrust = cacheKeys.map((key) => values.get(key));
      return { value: values.get(SWITCHES_KEY) };
    },
  });

  return { controls, storedBlock, storedTrust };
}
