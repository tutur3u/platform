import { readBoundedBody } from './body';
import {
  OPS_ASSERTION_HEADER,
  opsIdempotencyKey,
  sha256Hex,
  verifyOpsAssertion,
} from './ops-auth';

export const RECEIVER_WINDOW_MS = 120_000;
const MAX_RECEIVER_BYTES = 16 * 1024;
const KEY = /^[A-Za-z0-9:._|%-]{1,200}$/u;
const encoder = new TextEncoder();

async function hmacKey(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

export async function signWebhook(
  secret: string,
  timestamp: number,
  body: string
) {
  const mac = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret, 'sign'),
    encoder.encode(`${timestamp}.${body}`)
  );
  return Array.from(new Uint8Array(mac), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

type Policy = {
  shards: ReadonlySet<string>;
  features: ReadonlySet<string>;
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function allowedHallAction(value: unknown, policy: Policy) {
  if (
    !object(value) ||
    typeof value.id !== 'string' ||
    value.source !== 'edufest-sentinel' ||
    !KEY.test(value.id) ||
    typeof value.revert !== 'boolean' ||
    !object(value.params)
  )
    return false;
  const params = value.params;
  if (value.revert !== value.id.endsWith(':revert')) return false;
  switch (value.kind) {
    case 'shard.restart':
      return (
        !value.revert &&
        Object.keys(params).length === 1 &&
        typeof params.shard === 'string' &&
        policy.shards.has(params.shard)
      );
    case 'ratelimit.tighten':
      return (
        Object.keys(params).length === 2 &&
        params.factor === 0.5 &&
        typeof params.minutes === 'number' &&
        Number.isInteger(params.minutes) &&
        params.minutes >= 1 &&
        params.minutes <= 15
      );
    case 'killswitch.flip':
      return (
        Object.keys(params).length === 2 &&
        typeof params.feature === 'string' &&
        policy.features.has(params.feature) &&
        params.off === !value.revert
      );
    default:
      return false;
  }
}

interface ReceiverOptions {
  request: Pick<Request, 'body' | 'headers'>;
  secret: string;
  now: number;
  namespace: string;
  allow: (value: unknown, key: string) => boolean;
  /**
   * Atomically claim the namespaced key with its body fingerprint. A matching
   * completed claim returns its stored outcome. A conflicting body is rejected.
   * Pending claims are resumed via a transactional mutation or downstream
   * idempotency using this same key. Return 200 only after durable confirmation.
   */
  commit: (key: string, fingerprint: string, value: unknown) => Promise<number>;
}

export async function receiveWebhook(
  options: ReceiverOptions
): Promise<number> {
  const { request, secret, now, namespace, allow, commit } = options;
  const read = await readBoundedBody(request, MAX_RECEIVER_BYTES);
  if (read.kind !== 'ok') return read.kind === 'too-large' ? 413 : 400;
  const { headers } = request;
  const body = read.text;
  const rawTimestamp = headers.get('x-edufest-timestamp') ?? '';
  const timestamp = Number(rawTimestamp);
  const signature = headers.get('x-edufest-signature') ?? '';
  const key = headers.get('idempotency-key') ?? '';
  if (
    !/^\d{1,16}$/u.test(rawTimestamp) ||
    !Number.isSafeInteger(timestamp) ||
    Math.abs(now - timestamp) > RECEIVER_WINDOW_MS ||
    !/^[a-f0-9]{64}$/u.test(signature) ||
    secret.length < 32
  )
    return 401;
  if (!KEY.test(key)) return 400;
  const bytes = Uint8Array.from(signature.match(/../gu) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  );
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret, 'verify'),
      bytes,
      encoder.encode(`${timestamp}.${body}`)
    ))
  )
    return 401;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return 400;
  }
  if (!allow(value, key)) return 403;
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(body));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return commit(`${namespace}:${key}`, fingerprint, value);
}

export async function receiveHallAction(options: {
  request: Pick<Request, 'body' | 'headers'>;
  path: string;
  key: Uint8Array;
  nowSeconds: number;
  policy: Policy;
  claimNonce: (nonce: string, expiresAtSeconds: number) => Promise<boolean>;
  /** Atomically deduplicates by key and fingerprint and confirms the effect. */
  commit: (
    key: string,
    fingerprint: string,
    value: unknown,
    confirmOnly: boolean
  ) => Promise<number>;
}) {
  const { request } = options;
  const read = await readBoundedBody(request, MAX_RECEIVER_BYTES);
  if (read.kind !== 'ok') return read.kind === 'too-large' ? 413 : 400;
  const body = read.text;
  const idempotencyKey = request.headers.get('idempotency-key') ?? '';
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      idempotencyKey
    )
  )
    return 400;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return 400;
  }
  if (
    !object(value) ||
    typeof value.kind !== 'string' ||
    typeof value.id !== 'string'
  )
    return 400;
  const confirmOnly = request.headers.get('x-edufest-confirm-only') === '1';
  if (
    !(await verifyOpsAssertion({
      ...options,
      body,
      confirmOnly,
      header: request.headers.get(OPS_ASSERTION_HEADER),
      kind: value.kind,
      idempotencyKey,
    }))
  )
    return 401;
  if (
    !allowedHallAction(value, options.policy) ||
    (await opsIdempotencyKey(value.id)) !== idempotencyKey
  )
    return 403;
  return options.commit(
    idempotencyKey,
    await sha256Hex(body),
    value,
    confirmOnly
  );
}
