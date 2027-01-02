import { randomBytes } from 'node:crypto';
import { getUpstashRatelimitRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import {
  attemptRecord,
  type DesktopSignInRequest,
  digest,
  isTrusted,
} from './attempt';
import { CODE_TTL_SECONDS } from './config';
import { hash } from './proof';

const approvedAttempt = attemptRecord.extend({
  userId: z.uuid(),
  /** The browser session that pressed the button. */
  sessionId: z.uuid(),
  approvedAt: z.number().int().positive(),
  /** The language of the page with the button, for the email. */
  locale: z.enum(['en', 'vi']),
});

export type ApprovedAttempt = z.infer<typeof approvedAttempt>;

/** The store sees only a hash: nobody who reads it can use a code. */
const codeKey = (code: string) => `desktop-sign-in:v2:code:${hash(code)}`;

/** One code for an attempt that approve has just used up. */
export async function issueCode(
  values: DesktopSignInRequest,
  person: { userId: string; sessionId: string },
  locale: 'en' | 'vi'
) {
  const record = approvedAttempt.parse({
    ...values,
    userId: person.userId,
    sessionId: person.sessionId,
    approvedAt: Date.now(),
    locale,
  });
  const redis = await getUpstashRatelimitRedisClient();
  if (!redis) throw new Error('code store unavailable');
  const code = randomBytes(32).toString('base64url');
  const stored = await redis.set(codeKey(code), JSON.stringify(record), {
    ex: CODE_TTL_SECONDS,
    nx: true,
  });
  if (stored !== 'OK') throw new Error('code not stored');
  return code;
}

/** Reads a code and removes it in one step, whatever comes of it. */
export async function useCode(code: string) {
  if (!digest.safeParse(code).success) return null;
  const redis = await getUpstashRatelimitRedisClient();
  if (!redis) throw new Error('code store unavailable');
  const value: unknown = await redis.eval(
    "return redis.call('GETDEL', KEYS[1])",
    [codeKey(code)],
    []
  );
  const record = approvedAttempt.safeParse(
    typeof value === 'string' ? JSON.parse(value) : value
  ).data;
  if (!record || !isTrusted(record)) return null;
  const age = Date.now() - record.approvedAt;
  return age >= 0 && age < CODE_TTL_SECONDS * 1000 ? record : null;
}

/** Where the browser takes the code: this Mac, and the app's own port. */
export function returnAddress({ port, state }: ApprovedReturn, code: string) {
  const address = new URL(`http://127.0.0.1:${port}/signed-in`);
  address.searchParams.set('code', code);
  address.searchParams.set('state', state);
  return address.href;
}

type ApprovedReturn = Pick<DesktopSignInRequest, 'port' | 'state'>;
