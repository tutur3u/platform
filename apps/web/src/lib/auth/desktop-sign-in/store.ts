import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import { configureWebIdentityAbuseGuard } from '@/lib/web-identity-abuse-guard';
import { MADE_SESSION_TTL_SECONDS } from './config';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A store that is missing, switched off or silent throws or refuses. */
async function noteStore(userId: string, address: string) {
  configureWebIdentityAbuseGuard();
  const store = await getUpstashRestRedisClient({
    family: 'replay',
    // Only shares the load between callers; any address finds the note.
    fairness: { principal: userId, source: guardSourceBucket(address) },
  });
  if (!store) throw new Error('note store unavailable');
  return store;
}

const noteKey = (sessionId: string) => `desktop-sign-in:made:${sessionId}`;

/** Notes a session this flow made, so that it can't approve another one. */
export async function noteMadeSession(
  userId: string,
  sessionId: string,
  address: string
) {
  const store = await noteStore(userId, address);
  const stored = await store.set(noteKey(sessionId), '1', {
    ex: MADE_SESSION_TTL_SECONDS,
  });
  if (stored !== 'OK') throw new Error('note not stored');
}

export async function isMadeSession(
  userId: string,
  sessionId: string,
  address: string
) {
  const store = await noteStore(userId, address);
  return (await store.get(noteKey(sessionId))) !== null;
}

async function within(key: string, windowMs: number, maxRequests: number) {
  const result = await checkRateLimitRedis(
    `auth:desktop-sign-in:${key}`,
    { maxRequests, windowMs },
    { failClosed: true }
  );
  return result.allowed;
}

export async function mayPress(userId: string, address: string) {
  const answers = await Promise.all([
    within(`press:account:${userId}`, MINUTE, 10),
    within(`press:address:${guardSourceBucket(address)}`, MINUTE, 30),
  ]);
  return answers.every(Boolean);
}

/** Counts only presses that passed every other check. */
export function mayApprove(userId: string) {
  return within(`approve:${userId}`, DAY, 10);
}

export function mayExchange(address: string) {
  return within(`exchange:address:${guardSourceBucket(address)}`, MINUTE, 30);
}
