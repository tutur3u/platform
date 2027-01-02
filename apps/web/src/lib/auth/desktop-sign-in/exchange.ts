import { timingSafeEqual } from 'node:crypto';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { getUpstashRatelimitRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import { openAppSession } from './app-session';
import { digest } from './attempt';
import { verifierFor } from './channels';
import { type ApprovedAttempt, useCode } from './code';
import { logDesktopSignIn } from './config';
import {
  APP_KEY_TTL_SECONDS,
  appKeyName,
  hash,
  proofHash,
  readKeyRecord,
} from './proof';
import { isAppCall, readSmallBody } from './request';
import { mayExchange } from './store';

export const DESKTOP_EXCHANGE_PATH = '/api/v1/auth/desktop-sign-in/exchange';

const body = z.strictObject({
  code: digest,
  /** The secret behind the challenge. Only the app that began has it. */
  verifier: digest,
  state: digest,
  /** Only for an attempt that began with a proof, and then both. */
  installation: digest.optional(),
  assertion: z.string().min(1).max(21848).optional(),
});

const headers = { 'Cache-Control': 'private, no-store' };

function refuse(reason: string, status = 403) {
  logDesktopSignIn('exchange', reason);
  return new Response(null, { status, headers });
}

const isSame = (one: string, other: string) => {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
};

// Two answers at once can't both count: the second finds another counter.
const advance = `
local old = redis.call('GET', KEYS[1])
if not old then return 0 end
local record = cjson.decode(old)
if record.counter ~= tonumber(ARGV[1]) or record.publicKey ~= ARGV[2] then return 0 end
if tonumber(ARGV[3]) <= tonumber(ARGV[1]) then return 0 end
redis.call('SET', KEYS[1], ARGV[4], 'EX', ARGV[5])
return 1`;

/** The key that began this sign-in also ends it. The code is its one use. */
async function isSameApp(
  values: ApprovedAttempt,
  { code, installation, assertion }: z.infer<typeof body>
) {
  // Without a proof at the start, one that comes now counts for nothing.
  if (values.installation === null)
    return installation === undefined && assertion === undefined;
  if (!installation || !assertion) return false;
  if (!isSame(installation, values.installation)) return false;
  const redis = await getUpstashRatelimitRedisClient();
  if (!redis) throw new Error('key store unavailable');
  const name = appKeyName(values.channel, values.installation);
  const stored: unknown = await redis.get(name);
  if (stored === null) return false;
  const { counter, publicKey } = readKeyRecord(stored);
  const next = await verifierFor(values.channel, values.version)
    .assert({
      assertion,
      counter,
      publicKey,
      requestHash: proofHash('exchange', DESKTOP_EXCHANGE_PATH, values, code),
      platform: 'macos',
    })
    .catch(() => null);
  if (next === null) return false;
  const record = JSON.stringify({ publicKey, counter: next });
  const done = await redis.eval(
    advance,
    [name],
    [counter, publicKey, next, record, APP_KEY_TTL_SECONDS]
  );
  return done === 1;
}

/**
 * Turns the code that the browser brought back into a session for the app. The
 * code is used up before anything is compared, so a wrong try ends it. The
 * answer carries the session only as cookies and never in its text.
 */
export async function exchangeDesktopSignIn(request: Request) {
  if (!isAppCall(request, DESKTOP_EXCHANGE_PATH)) return refuse('not-the-app');
  try {
    const address = extractIPFromRequest(request.headers);
    if (!(await mayExchange(address))) return refuse('limit', 429);
    const raw = await readSmallBody(request, 24_576);
    const input = raw === null ? null : readInput(raw);
    if (!input) return refuse('invalid', 400);

    const values = await useCode(input.code);
    if (!values) return refuse('expired');
    if (
      !isSame(hash(input.verifier), values.challenge) ||
      !isSame(input.state, values.state)
    )
      return refuse('another-attempt');
    if (!(await isSameApp(values, input))) return refuse('proof');
    if (!(await openAppSession(request, values, address)))
      return refuse('account');
    return Response.json({ success: true }, { headers });
  } catch {
    return refuse('unavailable', 503);
  }
}

function readInput(raw: string) {
  try {
    return body.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}
