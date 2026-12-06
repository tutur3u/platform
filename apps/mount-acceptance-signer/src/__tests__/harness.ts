import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createLedgerStore } from '../ledger-store';
import { encodeBase64Url, type Bytes } from '../key-set';
import { receiptPayload, type SignRequest } from '../receipt';
import { signRequestHeaders } from '../request-auth';
import { createSignHandler, SIGN_PATH } from '../sign-handler';
import { importSigningKey } from '../signing-key';
import { memorySql } from './sqlite';

export const NOW = Date.parse('2026-12-01T10:05:00.000Z');
export const SHA = 'a'.repeat(40);
export const SOURCE_SHA = 'c'.repeat(40);
export const uuid = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

export function randomKey() {
  const bytes = new Uint8Array(randomBytes(32)) as Bytes;
  return { bytes, text: encodeBase64Url(bytes) };
}

/** A throwaway Ed25519 key pair, held in memory only. */
export function throwawayKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }) as string,
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

export const DEPLOYED = '2026-12-01T10:00:00.000Z';

export function requestFor(app = 'drive', overrides = {}): SignRequest {
  const satelliteWorker =
    app === 'storefront' ? 'tuturuuu-storefront-wave1' : `tuturuuu-${app}`;
  const gatewayId = {
    worker: 'tuturuuu-gateway',
    deploymentId: uuid(1),
    versionId: uuid(2),
  };
  const satelliteId = {
    worker: satelliteWorker,
    deploymentId: uuid(3),
    versionId: uuid(4),
  };
  return {
    app,
    captured: {
      qaStartedAt: new Date(NOW - 120_000).toISOString(),
      gateway: gatewayId,
      satellite: satelliteId,
    },
    gateway: { ...gatewayId, deployedAt: DEPLOYED },
    satellite: { ...satelliteId, deployedAt: DEPLOYED },
    gitSha: SHA,
    qaRunId: 'qa-run-000001',
    qaEvidenceSha256: 'b'.repeat(64),
    verifiedAt: new Date(NOW - 30_000).toISOString(),
    ...overrides,
  };
}

export async function signedRequest(input: {
  key: Bytes;
  body: unknown;
  nowMs?: number;
  path?: string;
  method?: string;
  raw?: string;
}): Promise<Request> {
  const text = input.raw ?? JSON.stringify(input.body);
  const body = new TextEncoder().encode(text);
  const path = input.path ?? SIGN_PATH;
  const method = input.method ?? 'POST';
  const headers = await signRequestHeaders({
    key: input.key,
    method: 'POST',
    path: SIGN_PATH,
    body,
    nowMs: input.nowMs ?? NOW,
  });
  return new Request(`https://signer.internal${path}`, {
    method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: method === 'POST' ? text : undefined,
  });
}

export async function handlerFixture(
  overrides: Partial<Parameters<typeof createSignHandler>[0]> = {}
) {
  const caller = randomKey();
  const signing = throwawayKey();
  const { sql, transaction } = memorySql();
  const store = createLedgerStore(sql, transaction);
  const key = await importSigningKey(signing.privatePem);
  const state = { now: NOW, counter: 0 };
  const handler = createSignHandler({
    now: () => state.now,
    correlationId: () => `corr-${++state.counter}`,
    randomBytes: () => {
      const bytes = new Uint8Array(16);
      bytes.fill(state.counter + 1);
      return bytes;
    },
    callerKeys: () => ({ current: caller.bytes, previous: null }),
    signingKey: async () => key,
    ledger: { admit: async (runId) => store.admit(runId, state.now) },
    ...overrides,
  });
  return { handler, caller, signing, store, state, key };
}

/** Captures every console line, so a test can prove what was never logged. */
export function captureLogs() {
  const lines: string[] = [];
  const record = (...args: unknown[]) => {
    lines.push(args.map((arg) => String(arg)).join(' '));
  };
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (method) => vi.spyOn(console, method).mockImplementation(record)
  );
  return {
    lines,
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

type Verifier = {
  verifyWebMountActivation: (input: Record<string, unknown>) => Promise<void>;
  acceptanceKeyFingerprint: (key: unknown) => string;
  mountAcceptancePayload: (receipt: unknown) => Buffer;
  assertReceiptSet: (receipts: unknown) => void;
};

const VERIFIER = new URL(
  '../../../../scripts/ci/web-mount-serving.mjs',
  import.meta.url
).href;

/** The REAL publish verifier, imported from scripts/ci. */
export async function realVerifier(): Promise<Verifier> {
  return (await import(/* @vite-ignore */ VERIFIER)) as Verifier;
}

/** A Workers readback in which the request's own ids are the live 100% ones. */
export function liveFor(
  request: SignRequest,
  deployedAt = '2026-12-01T10:00:00Z'
) {
  const paths = `/${request.app},/${request.app}/*`;
  const bindingName = `MOUNT_${request.app.toUpperCase()}`;
  const serving = {
    [request.gateway.worker]: request.gateway,
    [request.satellite.worker]: request.satellite,
  };
  const bindings: Record<string, unknown[]> = {
    [request.gateway.worker]: [
      { type: 'plain_text', name: 'GATEWAY_MOUNTED_PATHS', text: paths },
      { type: 'service', name: bindingName, service: request.satellite.worker },
    ],
    [request.satellite.worker]: [],
  };
  const read = async (worker: string, path: string) => {
    const own = serving[worker];
    if (!own) throw new Error('unexpected worker');
    if (path === 'deployments') {
      return {
        deployments: [
          {
            id: own.deploymentId,
            created_on: deployedAt,
            versions: [{ version_id: own.versionId, percentage: 100 }],
          },
        ],
      };
    }
    return { id: own.versionId, resources: { bindings: bindings[worker] } };
  };
  const config = {
    vars: { GATEWAY_MOUNTED_PATHS: paths },
    services: [{ binding: bindingName, service: request.satellite.worker }],
  };
  return { read, config };
}

/** Verifies `receipt` with the real verifier against the live ids of `request`. */
export async function verifyWithRealVerifier(input: {
  receipt: unknown;
  request: SignRequest;
  publicPem: string;
  nowMs?: number;
  sourceSha?: string;
  isAncestor?: (ancestor: string, descendant: string) => Promise<boolean>;
}) {
  const verifier = await realVerifier();
  const publicKey = input.publicPem;
  const { read, config } = liveFor(input.request);
  await verifier.verifyWebMountActivation({
    app: input.request.app,
    config,
    receipt: input.receipt,
    publicKey,
    keyFingerprint: verifier.acceptanceKeyFingerprint(
      createPublicKey(publicKey)
    ),
    read,
    now: input.nowMs ?? NOW,
    sourceSha: input.sourceSha ?? SOURCE_SHA,
    isAncestor:
      input.isAncestor ?? (async (ancestor: string) => ancestor === SHA),
  });
}

export { expect, receiptPayload };

const QA_CLIENT = new URL(
  '../../../../scripts/ci/mount-acceptance-qa-client.mjs',
  import.meta.url
).href;

/** Headers built by the Automations QA client (scripts/ci), not by this app. */
export async function clientRequestHeaders(input: {
  callerKey: string;
  body: string;
  nowMs: number;
}): Promise<Record<string, string>> {
  const client = (await import(/* @vite-ignore */ QA_CLIENT)) as {
    requestHeaders: (input: {
      callerKey: string;
      body: string;
      nowMs: number;
    }) => Record<string, string>;
  };
  return client.requestHeaders(input);
}
