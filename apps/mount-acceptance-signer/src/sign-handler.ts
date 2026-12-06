/**
 * The sign entry's request handler, framework-free so unit tests drive it
 * with an in-memory ledger. Checks run cheapest first, and nothing reaches
 * the ledger before the caller HMAC, the body, the field shapes, the
 * allowlist and the freshness window have passed:
 *
 *   method + path → body size → config → caller HMAC + skew → strict body →
 *   fields + allowlist + verifiedAt window → key import → ledger (run id
 *   claim + daily budget) → sign
 *
 * The signing key is imported before the claim so a misconfigured key does
 * not spend a run id. There is no outbound request, no retry and no queue.
 * Every log line carries a correlation ID and an outcome class only: no key,
 * app, identifier or body. An unexpected throw answers `misconfigured`.
 */
import type { Bytes, KeySet } from './key-set';
import type { AdmitResult } from './ledger-store';
import {
  callbackFor,
  parseSignRequest,
  RECEIPT_DOMAIN,
  RECEIPT_LIFETIME_MS,
  type ReceiptFields,
  receiptPayload,
} from './receipt';
import { verifyRequestAuth } from './request-auth';
import { encodeBase64Url } from './key-set';
import { toStandardBase64 } from './signing-key';

export const SIGN_PATH = '/v1/mount-acceptance/sign';
export const MAX_BODY_BYTES = 4_096;

export interface LedgerPort {
  admit(runId: string): Promise<AdmitResult>;
}

export type SignHandlerDeps = Readonly<{
  now: () => number;
  correlationId: () => string;
  /** 16 random bytes for the receipt nonce. */
  randomBytes: () => Uint8Array;
  callerKeys: () => KeySet | null;
  signingKey: () => Promise<CryptoKey | null>;
  ledger: LedgerPort;
  /** The signed bytes; tests inject a mutant that drops a field. */
  payload?: (receipt: ReceiptFields) => Uint8Array<ArrayBuffer>;
}>;

const STATUS: Record<string, number> = {
  not_found: 404,
  method_not_allowed: 405,
  payload_too_large: 413,
  unauthenticated: 401,
  invalid_request: 400,
  unknown_app: 422,
  worker_mismatch: 422,
  deployment_drift: 409,
  deployed_after_qa_start: 422,
  invalid_qa_window: 422,
  verified_stale: 422,
  verified_future: 422,
  replayed: 409,
  budget_exhausted: 429,
  misconfigured: 503,
  unavailable: 503,
  replay_capacity: 503,
  signing_failed: 500,
};

function json(status: number, body: Record<string, unknown>, id: string) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'x-correlation-id': id },
  });
}

/** A coded refusal: the error class and the correlation ID, nothing else. */
export function refusal(error: string, correlationId: string): Response {
  console.warn('[mount-acceptance-signer] refused', correlationId, error);
  return json(STATUS[error] ?? 500, { error, correlationId }, correlationId);
}

async function readBody(request: Request): Promise<Bytes | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

const LONE_SURROGATE = /\p{Cs}/u;

/** Refuses a `__proto__` member and any ill-formed string at any depth. */
function strictMember(key: string, value: unknown) {
  if (key === '__proto__') throw new SyntaxError('member not allowed');
  if (
    LONE_SURROGATE.test(key) ||
    (typeof value === 'string' && LONE_SURROGATE.test(value))
  ) {
    throw new SyntaxError('ill-formed string');
  }
  return value;
}

/**
 * The body must be compact JSON with no duplicate key at any depth (a
 * duplicate re-serializes shorter), so the bytes the HMAC covers and the
 * value checked are one and the same.
 */
function parseBody(body: Bytes): unknown {
  let text: string;
  let parsed: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
    parsed = JSON.parse(text, strictMember);
  } catch {
    return undefined;
  }
  return JSON.stringify(parsed) === text ? parsed : undefined;
}

export function createSignHandler(deps: SignHandlerDeps) {
  const payloadOf = deps.payload ?? receiptPayload;

  async function handle(
    request: Request,
    refuse: (error: string) => Response,
    correlationId: string
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== SIGN_PATH || url.search !== '') {
      return refuse('not_found');
    }
    if (request.method !== 'POST') return refuse('method_not_allowed');

    const body = await readBody(request);
    if (!body) return refuse('payload_too_large');
    const auth = await verifyRequestAuth({
      method: request.method,
      path: url.pathname,
      headers: request.headers,
      body,
      keys: deps.callerKeys(),
      nowMs: deps.now(),
    });
    if (!auth.ok) return refuse(auth.error);

    const parsed = parseBody(body);
    if (parsed === undefined) return refuse('invalid_request');
    const checked = parseSignRequest(parsed, deps.now());
    if (!checked.ok) return refuse(checked.error);
    const input = checked.request;

    const key = await deps.signingKey();
    if (!key) return refuse('misconfigured');

    let admitted: AdmitResult;
    try {
      admitted = await deps.ledger.admit(input.qaRunId);
    } catch {
      return refuse('unavailable');
    }
    if (!admitted.ok) return refuse(admitted.error);

    const receipt: ReceiptFields = {
      app: input.app,
      callback: callbackFor(input.app),
      gateway: input.captured.gateway,
      satellite: input.captured.satellite,
      gitSha: input.gitSha,
      qaRunId: input.qaRunId,
      qaEvidenceSha256: input.qaEvidenceSha256,
      qaStartedAt: input.captured.qaStartedAt,
      verifiedAt: input.verifiedAt,
      expiresAt: new Date(
        Date.parse(input.verifiedAt) + RECEIPT_LIFETIME_MS
      ).toISOString(),
      nonce: encodeBase64Url(deps.randomBytes()),
    };
    let signature: string;
    try {
      signature = toStandardBase64(
        new Uint8Array(
          await crypto.subtle.sign('Ed25519', key, payloadOf(receipt))
        )
      );
    } catch {
      return refuse('signing_failed');
    }
    console.info('[mount-acceptance-signer] signed', correlationId);
    return json(
      200,
      { format: RECEIPT_DOMAIN, ...receipt, signature },
      correlationId
    );
  }

  return async function signHandler(request: Request): Promise<Response> {
    const correlationId = deps.correlationId();
    const refuse = (error: string) => refusal(error, correlationId);
    try {
      return await handle(request, refuse, correlationId);
    } catch {
      return refuse('misconfigured');
    }
  };
}
