import { createHash } from 'node:crypto';
import { getUpstashRatelimitRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import { channelNames, mayBegin } from './channels';
import { PAGE_TTL_SECONDS } from './config';

export const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

// Only the start service may write this namespace. The browser
// never supplies the channel, version, key, time, state or challenge.
export const returnPort = z.number().int().min(1024).max(65535);

/** What the person has chosen in the app. */
export const ways = [
  'google',
  'apple',
  'github',
  'microsoft',
  'passkey',
] as const;

export const attemptRecord = z.strictObject({
  attempt: digest,
  channel: z.enum(channelNames),
  version: z.string().min(1).max(64),
  /** The app's own key. Null when the channel asks for no proof. */
  installation: digest.nullable(),
  way: z.enum(ways),
  challenge: digest,
  state: digest,
  /** On 127.0.0.1, opened by the app for this attempt only. */
  port: returnPort,
  startedAt: z.number().int().positive(),
});

export type DesktopSignInRequest = z.infer<typeof attemptRecord>;

/** A build that is no longer trusted ends what it has begun. */
export function isTrusted({
  channel,
  version,
  installation,
}: Pick<DesktopSignInRequest, 'channel' | 'version' | 'installation'>) {
  return mayBegin(channel, version, installation !== null);
}

export function currentAttempt(record: unknown, id: string, now: number) {
  const values = attemptRecord.safeParse(record).data;
  if (!values || values.attempt !== id) return null;
  const age = now - values.startedAt;
  if (age < 0 || age >= PAGE_TTL_SECONDS * 1000) return null;
  return isTrusted(values) ? values : null;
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
