import { createHash } from 'node:crypto';
import { getUpstashRatelimitRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import { channelNames, channels } from './channels';
import { PAGE_TTL_SECONDS } from './config';

export const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

// Only the attested start service may write this namespace. The browser
// never supplies the channel, signing version, key, time, state or challenge.
const attempt = z.strictObject({
  attempt: digest,
  channel: z.enum(channelNames),
  version: z.string().min(1).max(64),
  installation: digest,
  challenge: digest,
  state: digest,
  startedAt: z.number().int().positive(),
});

export type DesktopSignInRequest = z.infer<typeof attempt>;

export function currentAttempt(record: unknown, id: string, now: number) {
  const values = attempt.safeParse(record).data;
  if (!values || values.attempt !== id) return null;
  const age = now - values.startedAt;
  if (age < 0 || age >= PAGE_TTL_SECONDS * 1000) return null;
  const versions: readonly string[] = channels[values.channel].versions;
  return versions.includes(values.version) ? values : null;
}

export function attemptKey(id: string) {
  return (
    'desktop-sign-in:v2:start:' + createHash('sha256').update(id).digest('hex')
  );
}

export async function readAttempt(id: string, consume = false) {
  if (!digest.safeParse(id).success) return null;
  try {
    const redis = await getUpstashRatelimitRedisClient();
    if (!redis) return null;
    const key = attemptKey(id);
    const value: unknown = consume
      ? await redis.eval("return redis.call('GETDEL', KEYS[1])", [key], [])
      : await redis.get(key);
    const record = typeof value === 'string' ? JSON.parse(value) : value;
    return currentAttempt(record, id, Date.now());
  } catch {
    return null;
  }
}
