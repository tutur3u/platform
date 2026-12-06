import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Readable } from 'node:stream';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clientRequestHeaders,
  randomKey,
  requestFor,
  signedRequest,
  throwawayKey,
  verifyWithRealVerifier,
} from './__tests__/harness';
import { bundleWorker } from './__tests__/bundle';
import { MAX_BODY_BYTES } from './sign-handler';
import { FORBIDDEN_MARKERS } from '../scripts/check-build-output.mjs';

// The real Worker bundle in workerd: WebCrypto Ed25519 and HMAC, the SQLite
// ledger object and the named entry point through a service binding.
// Miniflare 4's workerd supports compatibility dates up to 2026-08-06; the
// deployed config's later date adds no flag this Worker depends on.
const COMPATIBILITY_DATE = '2026-08-01';
const CALLER = `
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/__default') {
      return env.DEFAULT.fetch('https://signer.internal/v1/mount-acceptance/sign', { method: 'POST' });
    }
    return env.SIGNER.fetch(request);
  },
};`;

let workDir: string;
let script: string;
const callerKey = randomKey();
const signing = throwawayKey();
const runtimes: Miniflare[] = [];

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'mount-signer-runtime-'));
  await mkdir(join(workDir, 'bundle'));
  // MOUNT_SIGNER_ARTIFACT points the same tests at a sealed and restored
  // emitted artifact (scripts/seal-restore-artifact.mjs) instead of a bundle.
  script =
    process.env.MOUNT_SIGNER_ARTIFACT ??
    (await bundleWorker(join(workDir, 'bundle')));
}, 120_000);

afterAll(async () => {
  await Promise.all(runtimes.map((runtime) => runtime.dispose()));
  await rm(workDir, { recursive: true, force: true });
});

function runtime(bindings: Record<string, string> = {}) {
  const stdout: string[] = [];
  const mf = new Miniflare({
    handleRuntimeStdio(out: Readable, err: Readable) {
      for (const stream of [out, err]) {
        stream.on('data', (chunk: Buffer) => stdout.push(chunk.toString()));
      }
    },
    workers: [
      {
        name: 'caller',
        modules: true,
        script: CALLER,
        compatibilityDate: COMPATIBILITY_DATE,
        serviceBindings: {
          SIGNER: { name: 'signer', entrypoint: 'SignerEntry' },
          DEFAULT: 'signer',
        },
      },
      {
        name: 'signer',
        modules: true,
        scriptPath: script,
        modulesRoot: join(script, '..'),
        compatibilityDate: COMPATIBILITY_DATE,
        durableObjects: {
          SIGNER_LEDGER: { className: 'SignerLedger', useSQLite: true },
        },
        bindings: {
          MOUNT_ACCEPTANCE_SIGNING_KEY: signing.privatePem,
          MOUNT_ACCEPTANCE_CALLER_KEY: callerKey.text,
          ...bindings,
        },
      },
    ],
  });
  runtimes.push(mf);
  const send = async (
    body: unknown,
    key = callerKey.bytes,
    nowMs = Date.now()
  ) => {
    const request = await signedRequest({ key, body, nowMs });
    return mf.dispatchFetch('http://localhost/v1/mount-acceptance/sign', {
      method: 'POST',
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
  };
  return { mf, send, stdout };
}

const fresh = (n: number, app = 'drive') => {
  const now = Date.now();
  const base = requestFor(app, {
    qaRunId: `qa-runtime-${String(n).padStart(6, '0')}`,
    verifiedAt: new Date(now - 20_000).toISOString(),
  });
  return {
    ...base,
    captured: {
      ...base.captured,
      qaStartedAt: new Date(now - 120_000).toISOString(),
    },
  };
};

describe('signer Worker in workerd (built bundle)', () => {
  it('answers 404 on the default entry', async () => {
    const { mf } = runtime();
    expect((await mf.dispatchFetch('http://localhost/__default')).status).toBe(
      404
    );
  });

  it('signs a receipt that the real verifier accepts, and refuses replays and strangers', async () => {
    const { send, stdout } = runtime();
    const request = fresh(1);
    const response = await send(request);
    const receipt = (await response.json()) as Record<string, unknown>;
    expect(response.status, JSON.stringify(receipt)).toBe(200);
    await verifyWithRealVerifier({
      receipt,
      request,
      publicPem: signing.publicPem,
      nowMs: Date.now(),
    });

    // The same QA run: refused, whatever else changes.
    expect((await send(request)).status).toBe(409);
    expect((await send({ ...request, gitSha: 'b'.repeat(40) })).status).toBe(
      409
    );
    // Two concurrent copies of one fresh run: exactly one signs.
    const twin = fresh(2);
    const twins = (await Promise.all([send(twin), send(twin)])).map(
      (r) => r.status
    );
    expect(twins.sort()).toEqual([200, 409]);

    // A stranger's credential, an unknown app, deployment drift and a stale pass are refused.
    expect((await send(fresh(3), randomKey().bytes)).status).toBe(401);
    expect((await send({ ...fresh(4), app: 'tasks' })).status).toBe(422);
    const drifted = fresh(41);
    expect(
      (
        await send({
          ...drifted,
          satellite: {
            ...drifted.satellite,
            versionId: '00000009-0000-4000-8000-000000000000',
          },
        })
      ).status
    ).toBe(409);
    expect(
      (
        await send({
          ...fresh(5),
          verifiedAt: new Date(Date.now() - 600_000).toISOString(),
        })
      ).status
    ).toBe(422);
    // Every allowlisted app signs, storefront included.
    expect((await send(fresh(6, 'storefront'))).status).toBe(200);

    // Nothing sensitive reached the runtime's output.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const output = stdout.join('');
    expect(output).toContain('[mount-acceptance-signer]');
    for (const needle of [
      signing.privatePem.replace(/-----[A-Z ]+-----|\s/gu, ''),
      callerKey.text,
      request.qaRunId,
      request.gitSha,
      request.gateway.deploymentId,
      request.satellite.versionId,
      String(receipt.signature),
      String(receipt.nonce),
    ]) {
      expect(output).not.toContain(needle);
    }
  });

  it('accepts a request signed by the Automations QA client', async () => {
    const { mf } = runtime();
    const request = fresh(20);
    const body = JSON.stringify(request);
    const headers = await clientRequestHeaders({
      callerKey: callerKey.text,
      body,
      nowMs: Date.now(),
    });
    const response = await mf.dispatchFetch(
      'http://localhost/v1/mount-acceptance/sign',
      {
        method: 'POST',
        headers,
        body,
      }
    );
    expect(response.status).toBe(200);
    await verifyWithRealVerifier({
      receipt: await response.json(),
      request,
      publicPem: signing.publicPem,
      nowMs: Date.now(),
    });
  });

  it('refuses an oversized body', async () => {
    const { mf } = runtime();
    const response = await mf.dispatchFetch(
      'http://localhost/v1/mount-acceptance/sign',
      {
        method: 'POST',
        body: 'x'.repeat(MAX_BODY_BYTES + 1),
      }
    );
    expect(response.status).toBe(413);
  });

  it('answers misconfigured for a malformed signing key, without echoing it', async () => {
    const { send } = runtime({ MOUNT_ACCEPTANCE_SIGNING_KEY: 'not a key' });
    const response = await send(fresh(10));
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ error: 'misconfigured' });
    expect(text).not.toContain('not a key');
    // The run id was not spent: a configured signer would sign it.
  });

  it('answers misconfigured without a caller key and refuses every call', async () => {
    const { send } = runtime({ MOUNT_ACCEPTANCE_CALLER_KEY: '' });
    expect((await send(fresh(11))).status).toBe(503);
  });

  it('refuses a key that is valid PKCS#8 but not Ed25519', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const { send } = runtime({
      MOUNT_ACCEPTANCE_SIGNING_KEY: rsa.privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }) as string,
    });
    expect((await send(fresh(12))).status).toBe(503);
  });
});

describe('signer Worker bundle', () => {
  it('contains no outbound-request marker and no test fixture', async () => {
    const text = await readFile(script, 'utf8');
    for (const marker of FORBIDDEN_MARKERS)
      expect(text, marker).not.toContain(marker);
    for (const marker of [
      'node-saml',
      'harness',
      'generateKeyPairSync',
      'PRIVATE KEY-----\\n',
    ]) {
      expect(text, marker).not.toContain(marker);
    }
    expect(text).toContain('tuturuuu.web-mount.signed-in-acceptance/v3');
    expect(text).not.toContain('tuturuuu.web-mount.signed-in-acceptance/v1');
    expect(text).not.toContain('tuturuuu.web-mount.signed-in-acceptance/v2');
  });
});
