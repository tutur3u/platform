import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  parseArgs,
  parseSecrets,
  requestHeaders,
  run,
  SIGN_PATH,
} from './mount-acceptance-qa-client.mjs';
import { acceptanceKeyFingerprint } from './web-mount-serving.mjs';
import { identity, signReceipt, uuid } from './web-mount-test-fixture.mjs';

const callerKey = randomBytes(32).toString('base64url');
const cfReadToken = 'cf-read-token-0123456789abcdef';
const keys = generateKeyPairSync('ed25519');
const gateway = identity('tuturuuu-gateway', 1, 2);
const satellite = identity('tuturuuu-drive', 3, 4);
const SHA = 'a'.repeat(40);
const paths = '/drive,/drive/*';
const config = {
  vars: { GATEWAY_MOUNTED_PATHS: paths },
  services: [{ binding: 'MOUNT_DRIVE', service: 'tuturuuu-drive' }],
};
const scratch = mkdtempSync(join(tmpdir(), 'mount-qa-client-'));
const evidencePath = join(scratch, 'evidence.json');
writeFileSync(evidencePath, '{"journey":"drive signed-in"}');
const evidenceSha = createHash('sha256')
  .update('{"journey":"drive signed-in"}')
  .digest('hex');
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const URL_ = `https://signer.example.test${SIGN_PATH}`;
const argvFor = (extra = []) => [
  '--app',
  'drive',
  '--git-sha',
  SHA,
  '--qa-run-id',
  'qa-run-000001',
  '--evidence-file',
  evidencePath,
  '--signer-url',
  URL_,
  ...extra,
];
const secrets = JSON.stringify({ cfReadToken, callerKey });

function liveReader(state) {
  return async (worker, path) => {
    const served = state[worker];
    if (path === 'deployments') {
      return {
        deployments: [
          {
            id: served.deploymentId,
            created_on: '2020-01-01T00:00:00Z',
            versions: [{ version_id: served.versionId, percentage: 100 }],
          },
        ],
      };
    }
    return {
      id: served.versionId,
      resources: {
        bindings:
          worker === 'tuturuuu-gateway'
            ? [
                {
                  type: 'plain_text',
                  name: 'GATEWAY_MOUNTED_PATHS',
                  text: paths,
                },
                {
                  type: 'service',
                  name: 'MOUNT_DRIVE',
                  service: 'tuturuuu-drive',
                },
              ]
            : [],
      },
    };
  };
}

/** A signer double that signs exactly as the Worker does. */
function signerDouble(seen = []) {
  return async (url, init) => {
    seen.push({ url, init });
    const request = JSON.parse(init.body);
    const receipt = signReceipt(
      {
        format: 'tuturuuu.web-mount.signed-in-acceptance/v2',
        callback: `https://tuturuuu.com/${request.app}/verify-token`,
        ...request,
        expiresAt: new Date(
          Date.parse(request.verifiedAt) + 3_600_000
        ).toISOString(),
        nonce: randomBytes(16).toString('base64url'),
      },
      keys.privateKey
    );
    return Response.json(receipt);
  };
}

const state = () => ({
  'tuturuuu-gateway': gateway,
  'tuturuuu-drive': satellite,
});

test('prints a receipts object after reading the live ids and calling the signer once', async () => {
  const seen = [];
  const out = await run({
    argv: argvFor(),
    stdin: secrets,
    fetcher: signerDouble(seen),
    read: liveReader(state()),
    config,
  });
  const receipts = JSON.parse(out);
  assert.deepEqual(Object.keys(receipts), ['drive']);
  assert.equal(receipts.drive.qaEvidenceSha256, evidenceSha);
  assert.deepEqual(receipts.drive.gateway, gateway);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].init.redirect, 'error');
  const body = JSON.parse(seen[0].init.body);
  assert.deepEqual(Object.keys(body), [
    'app',
    'gateway',
    'satellite',
    'gitSha',
    'qaRunId',
    'qaEvidenceSha256',
    'verifiedAt',
  ]);
  // No secret travels in the URL or the body.
  for (const text of [seen[0].url, seen[0].init.body, out]) {
    assert.ok(!text.includes(cfReadToken) && !text.includes(callerKey));
  }
  assert.ok(seen[0].init.headers['x-ttr-mount-signature']);
});

test('verifies the signature when the public key is supplied and refuses a foreign key', async () => {
  const pem = join(scratch, 'pub.pem');
  writeFileSync(pem, keys.publicKey.export({ type: 'spki', format: 'pem' }));
  const options = {
    stdin: secrets,
    fetcher: signerDouble(),
    read: liveReader(state()),
    config,
  };
  await run({ argv: argvFor(['--public-key-file', pem]), ...options });
  const other = join(scratch, 'other.pem');
  writeFileSync(
    other,
    generateKeyPairSync('ed25519').publicKey.export({
      type: 'spki',
      format: 'pem',
    })
  );
  await assert.rejects(
    run({ argv: argvFor(['--public-key-file', other]), ...options }),
    /did not verify/u
  );
  assert.match(acceptanceKeyFingerprint(keys.publicKey), /^sha256:/u);
});

test('refuses when the signer refuses, answers another receipt, or the deployment moves', async () => {
  const base = {
    argv: argvFor(),
    stdin: secrets,
    read: liveReader(state()),
    config,
  };
  await assert.rejects(
    run({
      ...base,
      fetcher: async () =>
        Response.json({ error: 'replayed' }, { status: 409 }),
    }),
    /HTTP 409/u
  );
  const tampering = (change) => async (url, init) =>
    Response.json({
      ...(await (await signerDouble()(url, init)).json()),
      ...change,
    });
  await assert.rejects(
    run({ ...base, fetcher: tampering({ gitSha: 'b'.repeat(40) }) }),
    /gitSha differs/u
  );
  await assert.rejects(
    run({ ...base, fetcher: tampering({ qaRunId: 'qa-run-999999' }) }),
    /qaRunId differs/u
  );
  await assert.rejects(
    run({
      ...base,
      fetcher: tampering({ gateway: { ...gateway, versionId: uuid(9) } }),
    }),
    /gateway differs/u
  );
  const live = state();
  const moving = async (url, init) => {
    live['tuturuuu-drive'] = identity('tuturuuu-drive', 3, 7);
    return signerDouble()(url, init);
  };
  await assert.rejects(
    run({ ...base, read: liveReader(live), fetcher: moving }),
    /changed during the QA pass/u
  );
});

test('refuses a gateway that does not mount the app and a split rollout', async () => {
  const read = async (worker, path) => {
    const result = await liveReader(state())(worker, path);
    if (worker === 'tuturuuu-gateway' && path !== 'deployments')
      result.resources.bindings = [];
    return result;
  };
  await assert.rejects(
    run({
      argv: argvFor(),
      stdin: secrets,
      fetcher: signerDouble(),
      read,
      config,
    }),
    /not live on the gateway/u
  );
  const split = async (worker, path) => {
    const result = await liveReader(state())(worker, path);
    if (path === 'deployments')
      result.deployments[0].versions = [
        { version_id: uuid(1), percentage: 50 },
        { version_id: uuid(2), percentage: 50 },
      ];
    return result;
  };
  await assert.rejects(
    run({
      argv: argvFor(),
      stdin: secrets,
      fetcher: signerDouble(),
      read: split,
      config,
    }),
    /serving 100%/u
  );
});

test('merges into an existing set, replacing the app and dropping expired receipts', async () => {
  const kept = signReceipt(
    {
      format: 'tuturuuu.web-mount.signed-in-acceptance/v2',
      app: 'chat',
      callback: 'https://tuturuuu.com/chat/verify-token',
      gateway,
      satellite: identity('tuturuuu-chat', 5, 6),
      gitSha: SHA,
      qaRunId: 'qa-run-chat-1',
      qaEvidenceSha256: 'c'.repeat(64),
      verifiedAt: new Date(Date.now() - 600_000).toISOString(),
      expiresAt: new Date(Date.now() + 3_000_000).toISOString(),
      nonce: 'DDDDDDDDDDDDDDDDDDDDDD',
    },
    keys.privateKey
  );
  const expired = {
    ...kept,
    app: 'cms',
    expiresAt: '2020-01-01T00:00:00.000Z',
  };
  const mergePath = join(scratch, 'receipts.json');
  writeFileSync(
    mergePath,
    JSON.stringify({ chat: kept, cms: expired, drive: { stale: true } })
  );
  const out = JSON.parse(
    await run({
      argv: argvFor(['--merge-file', mergePath]),
      stdin: secrets,
      fetcher: signerDouble(),
      read: liveReader(state()),
      config,
    })
  );
  assert.deepEqual(Object.keys(out).sort(), ['chat', 'drive']);
  assert.equal(out.drive.qaRunId, 'qa-run-000001');
});

test('validates arguments and secrets, and keeps secrets out of argv', () => {
  assert.throws(
    () => parseArgs(argvFor(['--app', 'tasks'])),
    /given twice|Wave 4/u
  );
  assert.throws(
    () => parseArgs(argvFor().map((x) => (x === 'drive' ? 'tasks' : x))),
    /Wave 4/u
  );
  assert.throws(
    () =>
      parseArgs(
        argvFor().map((x) => (x === URL_ ? 'http://x.test' + SIGN_PATH : x))
      ),
    /https/u
  );
  assert.throws(
    () =>
      parseArgs(
        argvFor().map((x) => (x === URL_ ? 'https://x.test/other' : x))
      ),
    /path/u
  );
  assert.throws(
    () => parseArgs(argvFor().map((x) => (x === URL_ ? `${URL_}?a=1` : x))),
    /query/u
  );
  assert.throws(
    () => parseArgs(argvFor().map((x) => (x === SHA ? 'main' : x))),
    /40 lowercase/u
  );
  assert.throws(() => parseArgs(['--cf-token', 'x']), /unknown argument/u);
  assert.throws(() => parseArgs(['--app', 'drive']), /required/u);
  assert.throws(() => parseSecrets('nope'), /JSON object/u);
  assert.throws(
    () => parseSecrets('{"cfReadToken":"t","callerKey":"short"}'),
    /callerKey/u
  );
  assert.throws(
    () => parseSecrets(JSON.stringify({ cfReadToken, callerKey, extra: 'x' })),
    /unexpected/u
  );
  assert.throws(
    () =>
      parseSecrets(
        JSON.stringify({ cfReadToken, callerKey, accessClientId: 'x' })
      ),
    /go together/u
  );
});

test('the request headers match the signer canonical form (HMAC-SHA256 over audience, path, time, body hash)', () => {
  const body = '{"a":1}';
  const headers = requestHeaders({ callerKey, body, nowMs: 1_764_583_500_000 });
  assert.equal(headers['x-ttr-mount-timestamp'], '1764583500000');
  assert.match(headers['x-ttr-mount-signature'], /^[A-Za-z0-9_-]{43}$/u);
  assert.notEqual(
    headers['x-ttr-mount-signature'],
    requestHeaders({ callerKey, body: '{"a":2}', nowMs: 1_764_583_500_000 })[
      'x-ttr-mount-signature'
    ]
  );
});
