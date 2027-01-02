import { createHash, randomBytes } from 'node:crypto';
import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { getUpstashRatelimitRedisClient } from '@tuturuuu/utils/upstash-rest';
import { z } from 'zod';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import { attemptKey, digest, type DesktopSignInRequest } from './attempt';
import { channelNames, channels, verifierFor } from './channels';
import { DESKTOP_SIGN_IN_ORIGIN, PAGE_TTL_SECONDS } from './config';
import { readSmallBody } from './request';

const path = '/api/v1/auth/desktop-sign-in/start';
const prefix = 'desktop-sign-in:v2:';
const base = {
  channel: z.enum(channelNames),
  version: z.string().min(1).max(64),
  installation: digest,
  challenge: digest,
  state: digest,
};
const body = z.discriminatedUnion('action', [
  z.strictObject({ ...base, action: z.literal('challenge') }),
  z.strictObject({
    ...base,
    action: z.literal('prove'),
    nonce: digest,
    attestation: z.string().min(1).max(32768).optional(),
    assertion: z.string().min(1).max(21848),
  }),
]);

const keyRecord = z.strictObject({
  publicKey: z.string().min(1).max(512),
  counter: z.number().int().nonnegative(),
});

const random = () => randomBytes(32).toString('base64url');
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

export function proofHash(
  purpose: 'enroll' | 'start',
  input: Pick<DesktopSignInRequest, keyof typeof base>,
  nonce: string
) {
  return hash(
    JSON.stringify([
      'desktop-sign-in:v2',
      purpose,
      DESKTOP_SIGN_IN_ORIGIN,
      'POST',
      path,
      nonce,
      input.channel,
      channels[input.channel].id,
      input.version,
      input.installation,
      input.challenge,
      input.state,
    ])
  );
}

// Check and advance the installation counter in the same operation that
// publishes the browser attempt. An enrollment must never replace a key.
const publish = `
local old = redis.call('GET', KEYS[1])
if old then
  local record = cjson.decode(old)
  if record.counter ~= tonumber(ARGV[1]) or record.publicKey ~= ARGV[2] then return 0 end
elseif tonumber(ARGV[1]) ~= 0 then return 0 end
if tonumber(ARGV[3]) <= tonumber(ARGV[1]) or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('SET', KEYS[1], ARGV[4], 'EX', 7776000)
redis.call('SET', KEYS[2], ARGV[5], 'EX', ARGV[6])
return 1`;

const headers = { 'Cache-Control': 'private, no-store' };
const refuse = (status = 403) => new Response(null, { status, headers });

export async function startDesktopSignIn(request: Request) {
  if (
    request.method !== 'POST' ||
    request.url !== DESKTOP_SIGN_IN_ORIGIN + path ||
    request.headers.has('authorization') ||
    request.headers.has('cookie') ||
    request.headers.has('origin') ||
    request.headers.has('sec-fetch-site') ||
    request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
  )
    return refuse();
  try {
    const source = guardSourceBucket(extractIPFromRequest(request.headers));
    const limit = await checkRateLimitRedis(
      'auth:desktop-sign-in:start:' + source,
      { maxRequests: 30, windowMs: 60_000 },
      { failClosed: true }
    );
    if (!limit.allowed) return refuse(429);
    const raw = await readSmallBody(request, 56_320);
    if (!raw) return refuse();
    const input = body.parse(JSON.parse(raw));
    const { channel, version, installation, challenge, state } = input;
    const verifier = verifierFor(channel, version);
    const db = await getUpstashRatelimitRedisClient();
    if (!db) return refuse(503);
    const nonce = input.action === 'challenge' ? random() : input.nonce;
    const requestHash = proofHash('start', input, nonce);
    const nonceKey = prefix + 'nonce:' + requestHash;
    if (input.action === 'challenge') {
      const stored = await db.set(nonceKey, '1', { nx: true, ex: 60 });
      if (stored !== 'OK') return refuse(503);
      return Response.json({ nonce }, { headers });
    }
    if (
      (await db.eval("return redis.call('DEL', KEYS[1])", [nonceKey], [])) !== 1
    )
      return refuse();

    const key = prefix + 'key:' + channel + ':' + hash(installation);
    const stored = await db.get(key);
    let publicKey: string;
    let counter: number;
    if (stored === null) {
      if (!input.attestation) return refuse();
      const proof = await verifier.attest({
        attestation: input.attestation,
        keyId: installation,
        requestHash: proofHash('enroll', input, nonce),
      });
      if (proof.platform !== 'macos' || proof.environment !== 'production')
        return refuse();
      publicKey = proof.publicKey;
      counter = 0;
    } else {
      if (input.attestation) return refuse();
      ({ publicKey, counter } = keyRecord.parse(stored));
    }
    const next = await verifier.assert({
      assertion: input.assertion,
      counter,
      publicKey,
      requestHash,
      platform: 'macos',
    });
    const attempt = random();
    const record: DesktopSignInRequest = {
      attempt,
      channel,
      version,
      installation,
      challenge,
      state,
      startedAt: Date.now(),
    };
    const result = await db.eval(
      publish,
      [key, attemptKey(attempt)],
      [
        counter,
        publicKey,
        next,
        JSON.stringify({ publicKey, counter: next }),
        JSON.stringify(record),
        PAGE_TTL_SECONDS,
      ]
    );
    return result === 1 ? Response.json({ attempt }, { headers }) : refuse();
  } catch {
    return refuse();
  }
}
