import { afterEach, describe, expect, it } from 'vitest';
import { APP_WORKERS } from './allowlist';
import { encodeBase64Url } from './key-set';
import { RECEIPT_DOMAIN, type ReceiptFields } from './receipt';
import { MAX_CLOCK_SKEW_MS } from './request-auth';
import { MAX_BODY_BYTES, SIGN_PATH } from './sign-handler';
import {
  captureLogs,
  handlerFixture,
  NOW,
  requestFor,
  signedRequest,
  uuid,
  verifyWithRealVerifier,
} from './__tests__/harness';

let logs: ReturnType<typeof captureLogs> | null = null;
afterEach(() => {
  logs?.restore();
  logs = null;
});

async function call(
  fixture: Awaited<ReturnType<typeof handlerFixture>>,
  body: unknown,
  extra: Parameters<typeof signedRequest>[0] extends infer T
    ? Partial<T>
    : never = {}
) {
  const response = await fixture.handler(
    await signedRequest({ key: fixture.caller.bytes, body, ...extra })
  );
  return { response, json: (await response.json()) as Record<string, unknown> };
}

describe('a valid call', () => {
  it.each(Object.keys(APP_WORKERS))(
    'returns a receipt the real verifier accepts for %s',
    async (app) => {
      const fixture = await handlerFixture();
      const request = requestFor(app);
      const { response, json } = await call(fixture, request);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(Object.keys(json).sort()).toEqual([
        'app',
        'callback',
        'expiresAt',
        'format',
        'gateway',
        'gitSha',
        'nonce',
        'qaEvidenceSha256',
        'qaRunId',
        'qaStartedAt',
        'satellite',
        'signature',
        'verifiedAt',
      ]);
      expect(json.format).toBe(RECEIPT_DOMAIN);
      expect(json.callback).toBe(`https://tuturuuu.com/${app}/verify-token`);
      expect(
        Date.parse(json.expiresAt as string) -
          Date.parse(json.verifiedAt as string)
      ).toBe(3_600_000);
      await verifyWithRealVerifier({
        receipt: json,
        request,
        publicPem: fixture.signing.publicPem,
      });
    }
  );

  it('signs with the nonce it generated, never one the caller sent', async () => {
    const fixture = await handlerFixture();
    const first = await call(
      fixture,
      requestFor('drive', { qaRunId: 'qa-run-100001' })
    );
    const second = await call(
      fixture,
      requestFor('drive', { qaRunId: 'qa-run-100002' })
    );
    expect(first.json.nonce).not.toBe(second.json.nonce);
    expect(first.json.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/u);
  });
});

describe('refusals, binding by binding', () => {
  const base = requestFor();
  const cases: [string, Record<string, unknown>, number, string][] = [
    ['app', { app: 'tasks' }, 422, 'unknown_app'],
    [
      'worker name (satellite)',
      { satellite: { ...base.satellite, worker: 'tuturuuu-chat' } },
      422,
      'worker_mismatch',
    ],
    [
      'worker name (gateway)',
      { gateway: { ...base.gateway, worker: 'tuturuuu-web' } },
      422,
      'worker_mismatch',
    ],
    [
      'gateway deployment id',
      { gateway: { ...base.gateway, deploymentId: 'nope' } },
      400,
      'invalid_request',
    ],
    [
      'gateway version id',
      { gateway: { ...base.gateway, versionId: 'nope' } },
      400,
      'invalid_request',
    ],
    [
      'satellite deployment id',
      { satellite: { ...base.satellite, deploymentId: 'nope' } },
      400,
      'invalid_request',
    ],
    [
      'satellite version id',
      { satellite: { ...base.satellite, versionId: 'nope' } },
      400,
      'invalid_request',
    ],
    ['git SHA', { gitSha: 'main' }, 400, 'invalid_request'],
    ['QA run id', { qaRunId: 'x' }, 400, 'invalid_request'],
    [
      'QA evidence digest',
      { qaEvidenceSha256: 'z'.repeat(64) },
      400,
      'invalid_request',
    ],
    [
      'expiry (caller-supplied)',
      { expiresAt: new Date(NOW + 60_000).toISOString() },
      400,
      'invalid_request',
    ],
    [
      'nonce (caller-supplied)',
      { nonce: 'A'.repeat(22) },
      400,
      'invalid_request',
    ],
    [
      'verifiedAt (stale)',
      { verifiedAt: new Date(NOW - 6 * 60_000).toISOString() },
      422,
      'verified_stale',
    ],
    [
      'verifiedAt (future)',
      { verifiedAt: new Date(NOW + 2 * 60_000).toISOString() },
      422,
      'verified_future',
    ],
  ];
  it.each(cases)(
    'refuses a bad %s without spending a run id',
    async (_name, change, status, error) => {
      const fixture = await handlerFixture();
      const { response, json } = await call(fixture, { ...base, ...change });
      expect(response.status).toBe(status);
      expect(json.error).toBe(error);
      expect(fixture.store.liveCount()).toBe(0);
    }
  );

  it('refuses a replayed QA run id (one signature per run) and a different run succeeds', async () => {
    const fixture = await handlerFixture();
    expect((await call(fixture, base)).response.status).toBe(200);
    const again = await call(fixture, base);
    expect(again.response.status).toBe(409);
    expect(again.json.error).toBe('replayed');
    // Even for other fields, the run id is spent.
    const other = await call(fixture, { ...base, gitSha: 'b'.repeat(40) });
    expect(other.json.error).toBe('replayed');
    expect(
      (await call(fixture, { ...base, qaRunId: 'qa-run-000002' })).response
        .status
    ).toBe(200);
    expect(fixture.store.liveCount()).toBe(2);
  });

  it('refuses a malformed, duplicated, prototype-polluting or non-compact body', async () => {
    const fixture = await handlerFixture();
    const text = JSON.stringify(base);
    const bodies = [
      '{',
      '[]',
      'null',
      '"x"',
      text.replace('"qaRunId"', '"qaRunId":"qa-run-000009","qaRunId"'),
      text.replace(/^\{/u, '{"__proto__":{},'),
      JSON.stringify(base, null, 2),
      `${text} `,
      text.replace('qa-run-000001', 'qa-run-\\ud800'),
    ];
    for (const raw of bodies) {
      const { response, json } = await call(fixture, undefined, { raw });
      expect(response.status, raw).toBe(400);
      expect(json.error).toBe('invalid_request');
    }
    expect(fixture.store.liveCount()).toBe(0);
  });
});

describe('caller authentication', () => {
  it('refuses a missing, wrong, stale or body-mismatched credential', async () => {
    const fixture = await handlerFixture();
    const body = JSON.stringify(requestFor());
    const unsigned = new Request(`https://signer.internal${SIGN_PATH}`, {
      method: 'POST',
      body,
    });
    expect((await fixture.handler(unsigned)).status).toBe(401);

    const wrongKey = await signedRequest({
      key: new Uint8Array(32).fill(7),
      body: requestFor(),
    });
    expect((await fixture.handler(wrongKey)).status).toBe(401);

    const stale = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
      nowMs: NOW - MAX_CLOCK_SKEW_MS - 1,
    });
    expect((await fixture.handler(stale)).status).toBe(401);

    const signed = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
    });
    const tampered = new Request(signed.url, {
      method: 'POST',
      headers: signed.headers,
      body: JSON.stringify(requestFor('drive', { qaRunId: 'qa-run-999999' })),
    });
    expect((await fixture.handler(tampered)).status).toBe(401);
    expect(fixture.store.liveCount()).toBe(0);
  });

  it('refuses a replayed authenticated request through the run id claim', async () => {
    const fixture = await handlerFixture();
    const signed = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
    });
    const copy = signed.clone() as unknown as Request;
    expect((await fixture.handler(signed)).status).toBe(200);
    expect((await fixture.handler(copy)).status).toBe(409);
  });

  it('answers 404 and 405 before reading a body', async () => {
    const fixture = await handlerFixture();
    const wrongPath = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
      path: '/v1/other',
    });
    expect((await fixture.handler(wrongPath)).status).toBe(404);
    const query = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
      path: `${SIGN_PATH}?x=1`,
    });
    expect((await fixture.handler(query)).status).toBe(404);
    const get = await signedRequest({
      key: fixture.caller.bytes,
      body: requestFor(),
      method: 'GET',
    });
    expect((await fixture.handler(get)).status).toBe(405);
  });
});

describe('bounds and faults', () => {
  it('refuses an oversized body declared or streamed', async () => {
    const fixture = await handlerFixture();
    const huge = 'x'.repeat(MAX_BODY_BYTES + 1);
    const declared = new Request(`https://signer.internal${SIGN_PATH}`, {
      method: 'POST',
      headers: { 'content-length': String(huge.length) },
      body: huge,
    });
    expect((await fixture.handler(declared)).status).toBe(413);
    const streamed = new Request(`https://signer.internal${SIGN_PATH}`, {
      method: 'POST',
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(huge));
          controller.close();
        },
      }),
      // @ts-expect-error duplex is required by undici for stream bodies
      duplex: 'half',
    });
    expect((await fixture.handler(streamed)).status).toBe(413);
  });

  it('answers misconfigured for an absent caller key, and keeps the run id for an absent signing key', async () => {
    const noCaller = await handlerFixture({ callerKeys: () => null });
    const authFailure = await signedRequest({
      key: noCaller.caller.bytes,
      body: requestFor(),
    });
    expect((await noCaller.handler(authFailure)).status).toBe(503);

    const noKey = await handlerFixture({ signingKey: async () => null });
    const { response, json } = await call(noKey, requestFor());
    expect(response.status).toBe(503);
    expect(json.error).toBe('misconfigured');
    expect(noKey.store.liveCount()).toBe(0);
  });

  it('answers unavailable when the ledger throws, and 429 when the budget is spent', async () => {
    const broken = await handlerFixture({
      ledger: {
        admit: async () => {
          throw new Error('boom');
        },
      },
    });
    expect((await call(broken, requestFor())).json.error).toBe('unavailable');
    const spent = await handlerFixture({
      ledger: { admit: async () => ({ ok: false, error: 'budget_exhausted' }) },
    });
    expect((await call(spent, requestFor())).response.status).toBe(429);
    const full = await handlerFixture({
      ledger: { admit: async () => ({ ok: false, error: 'replay_capacity' }) },
    });
    expect((await call(full, requestFor())).response.status).toBe(503);
  });

  it('makes no outbound request while signing', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error('outbound request');
    }) as typeof fetch;
    try {
      const fixture = await handlerFixture();
      expect((await call(fixture, requestFor())).response.status).toBe(200);
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toBe(0);
  });
});

describe('logging', () => {
  it('logs a correlation id and an outcome class only', async () => {
    logs = captureLogs();
    const fixture = await handlerFixture();
    const base = requestFor();
    const bodies: unknown[] = [
      base,
      base,
      { ...base, qaRunId: 'qa-run-000002', app: 'tasks' },
      { ...base, qaRunId: 'qa-run-000003', gitSha: 'bad' },
      {
        ...base,
        qaRunId: 'qa-run-000004',
        verifiedAt: new Date(NOW - 9 * 60_000).toISOString(),
      },
    ];
    for (const body of bodies) await call(fixture, body);
    await fixture.handler(
      new Request(`https://signer.internal${SIGN_PATH}`, {
        method: 'POST',
        body: '{}',
      })
    );
    const responses = await call(fixture, {
      ...base,
      qaRunId: 'qa-run-000010',
    });
    const receipt = responses.json;

    expect(logs.lines.length).toBeGreaterThan(5);
    const shape =
      /^\[mount-acceptance-signer\] (?:signed corr-\d+|refused corr-\d+ [a-z_]+)$/u;
    for (const line of logs.lines) expect(line).toMatch(shape);

    const sensitive = [
      fixture.signing.privatePem.replace(/-----[A-Z ]+-----|\s/gu, ''),
      'PRIVATE KEY',
      encodeBase64Url(fixture.caller.bytes),
      uuid(1),
      uuid(2),
      uuid(3),
      uuid(4),
      base.qaRunId,
      base.gitSha,
      base.qaEvidenceSha256,
      base.verifiedAt,
      'drive',
      'tuturuuu-drive',
      'tuturuuu-gateway',
      receipt.signature as string,
      receipt.nonce as string,
    ];
    const joined = logs.lines.join('\n');
    for (const needle of sensitive) expect(joined).not.toContain(needle);
  });
});

describe('mutants: a signer that drops one binding is refused by the real verifier', () => {
  it('refuses deployment drift and deployed-after-QA-start without burning the run id', async () => {
    const fixture = await handlerFixture();
    const base = requestFor();
    const drift = await call(fixture, {
      ...base,
      satellite: { ...base.satellite, deploymentId: uuid(9) },
    });
    expect(drift.response.status).toBe(409);
    expect(drift.json.error).toBe('deployment_drift');
    const newer = await call(fixture, {
      ...base,
      satellite: {
        ...base.satellite,
        deployedAt: new Date(
          Date.parse(base.captured.qaStartedAt) + 1000
        ).toISOString(),
      },
    });
    expect(newer.response.status).toBe(422);
    expect(newer.json.error).toBe('deployed_after_qa_start');
    // Neither refusal spent the run id: a valid request with the same run id signs.
    expect(fixture.store.liveCount()).toBe(0);
    expect((await call(fixture, base)).response.status).toBe(200);
  });

  const FIELDS = [
    'domain',
    'app',
    'callback',
    'gateway worker',
    'gateway deployment',
    'gateway version',
    'satellite worker',
    'satellite deployment',
    'satellite version',
    'git SHA',
    'QA run id',
    'QA evidence digest',
    'qaStartedAt',
    'verifiedAt',
    'expiresAt',
    'nonce',
  ];
  it.each(FIELDS.map((name, index) => [name, index] as const))(
    'without %s',
    async (_name, index) => {
      const { receiptPayload } = await import('./receipt');
      const payload = (receipt: ReceiptFields) => {
        const array = JSON.parse(
          new TextDecoder().decode(receiptPayload(receipt))
        );
        array.splice(index, 1);
        return new TextEncoder().encode(JSON.stringify(array));
      };
      const fixture = await handlerFixture({ payload });
      const request = requestFor();
      const { response, json } = await call(fixture, request);
      expect(response.status).toBe(200);
      await expect(
        verifyWithRealVerifier({
          receipt: json,
          request,
          publicPem: fixture.signing.publicPem,
        })
      ).rejects.toThrow(/did not verify/u);
    }
  );

  it('control: the unmodified signer is accepted', async () => {
    const fixture = await handlerFixture();
    const request = requestFor();
    const { json } = await call(fixture, request);
    await verifyWithRealVerifier({
      receipt: json,
      request,
      publicPem: fixture.signing.publicPem,
    });
  });
});
