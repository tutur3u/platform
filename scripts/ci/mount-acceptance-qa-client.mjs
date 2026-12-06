#!/usr/bin/env node
/**
 * QA-pass client: after the signed-in QA run on a mounted app passes, read
 * the live 100%-serving gateway and satellite ids (read-only), ask the
 * mount-acceptance signer for a receipt, check it, and print the receipts
 * JSON for the VINEXT_MOUNT_ACCEPTANCE_RECEIPTS environment variable.
 *
 *   node scripts/ci/mount-acceptance-qa-client.mjs \
 *     --app drive --git-sha <40 hex> --qa-run-id <id> \
 *     --evidence-file <qa evidence file> --signer-url https://<host>/v1/mount-acceptance/sign \
 *     [--public-key-file <spki pem>] [--merge-file <receipts json>] \
 *     < qa-client.secrets.json
 *
 * Secrets never appear in argv or the environment: stdin carries one JSON
 * object `{ "cfReadToken", "callerKey", "accessClientId"?, "accessClientSecret"? }`
 * (redirect a 0600 file into it). The client makes one signer request and no
 * retry. Output is the receipts object only; errors name the failed check and
 * never echo a secret or the signer's body.
 */
import assert from 'node:assert/strict';
import { createHash, createHmac, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  readCommittedConfig,
  verifyMountBindings,
  WEB_ACTIVATION_APPS,
} from '../active-app-mounts.mjs';
import {
  assertReceiptFields,
  assertReceiptSet,
  mountAcceptancePayload,
} from './web-mount-receipt.mjs';
import {
  cloudflareMountRead,
  readServingWorker,
} from './web-mount-serving.mjs';

export const SIGN_PATH = '/v1/mount-acceptance/sign';
const REQUEST_DOMAIN = 'ttr-mount-acceptance-signer-request-v1';
const AUDIENCE = 'tuturuuu-mount-acceptance-signer';
const GATEWAY = 'tuturuuu-gateway';
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/u;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u;
const MAX_EVIDENCE_BYTES = 64 * 1024 * 1024;

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** The two request headers the signer's `verifyRequestAuth` expects. */
export function requestHeaders({ callerKey, body, nowMs }) {
  assert.match(
    callerKey ?? '',
    KEY_TEXT,
    'caller key must be 43 base64url characters'
  );
  const timestamp = String(nowMs);
  const canonical = [
    REQUEST_DOMAIN,
    AUDIENCE,
    'POST',
    SIGN_PATH,
    timestamp,
    b64url(createHash('sha256').update(body).digest()),
  ].join('\n');
  const signature = createHmac('sha256', Buffer.from(callerKey, 'base64url'))
    .update(canonical)
    .digest();
  return {
    'x-ttr-mount-timestamp': timestamp,
    'x-ttr-mount-signature': b64url(signature),
  };
}

export function parseArgs(argv) {
  const values = {};
  const flags = [
    'app',
    'git-sha',
    'qa-run-id',
    'evidence-file',
    'signer-url',
    'public-key-file',
    'merge-file',
  ];
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index]?.replace(/^--/u, '');
    assert.ok(flags.includes(name), `unknown argument ${argv[index]}`);
    assert.ok(argv[index + 1] !== undefined, `${argv[index]} needs a value`);
    assert.ok(!(name in values), `${argv[index]} given twice`);
    values[name] = argv[index + 1];
  }
  for (const required of [
    'app',
    'git-sha',
    'qa-run-id',
    'evidence-file',
    'signer-url',
  ]) {
    assert.ok(values[required], `--${required} is required`);
  }
  assert.ok(
    WEB_ACTIVATION_APPS.includes(values.app),
    'app is not a signed-in Wave 4 mount'
  );
  assert.match(
    values['git-sha'],
    /^[a-f0-9]{40}$/u,
    'git SHA must be 40 lowercase hex'
  );
  assert.match(values['qa-run-id'], RUN_ID, 'QA run id format');
  const url = new URL(values['signer-url']);
  assert.equal(url.protocol, 'https:', 'signer URL must be https');
  assert.equal(url.pathname, SIGN_PATH, `signer URL path must be ${SIGN_PATH}`);
  assert.equal(
    url.search + url.hash + url.username + url.password,
    '',
    'signer URL carries no query, fragment or credentials'
  );
  return values;
}

export function parseSecrets(text) {
  let secrets;
  try {
    secrets = JSON.parse(text);
  } catch {
    throw new Error('stdin must be one JSON object of secrets');
  }
  assert.ok(
    secrets && typeof secrets === 'object' && !Array.isArray(secrets),
    'stdin must be a JSON object'
  );
  const allowed = [
    'cfReadToken',
    'callerKey',
    'accessClientId',
    'accessClientSecret',
  ];
  assert.ok(
    Object.keys(secrets).every((key) => allowed.includes(key)),
    'stdin carries an unexpected secret'
  );
  assert.ok(secrets.cfReadToken?.trim(), 'cfReadToken is required');
  assert.match(secrets.callerKey ?? '', KEY_TEXT, 'callerKey is required');
  assert.equal(
    Boolean(secrets.accessClientId),
    Boolean(secrets.accessClientSecret),
    'Access client id and secret go together'
  );
  return secrets;
}

const identityOf = ({ serving }) => ({
  worker: serving.worker,
  deploymentId: serving.deploymentId,
  versionId: serving.versionId,
});

async function readLive(app, config, read) {
  const expected = config.services?.find(
    ({ binding }) => binding === `MOUNT_${app.toUpperCase()}`
  );
  assert.ok(expected, `${app}: no committed gateway mount service`);
  const [gateway, satellite] = await Promise.all([
    readServingWorker(GATEWAY, read),
    readServingWorker(expected.service, read),
  ]);
  verifyMountBindings(config, gateway.version, `/${app}`);
  return { gateway, satellite };
}

export async function run({
  argv,
  stdin,
  fetcher = fetch,
  read,
  config = readCommittedConfig(),
  now = () => Date.now(),
}) {
  const args = parseArgs(argv);
  const secrets = parseSecrets(stdin);
  const app = args.app;
  const readLiveWorker = read ?? cloudflareMountRead(secrets.cfReadToken);

  const evidence = readFileSync(args['evidence-file']);
  assert.ok(
    evidence.length > 0 && evidence.length <= MAX_EVIDENCE_BYTES,
    'QA evidence file is empty or too large'
  );
  const evidenceSha256 = createHash('sha256').update(evidence).digest('hex');

  const live = await readLive(app, config, readLiveWorker);
  const request = {
    app,
    gateway: identityOf(live.gateway),
    satellite: identityOf(live.satellite),
    gitSha: args['git-sha'],
    qaRunId: args['qa-run-id'],
    qaEvidenceSha256: evidenceSha256,
    verifiedAt: new Date(now()).toISOString(),
  };
  const body = JSON.stringify(request);
  const response = await fetcher(args['signer-url'], {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'content-type': 'application/json',
      ...requestHeaders({ callerKey: secrets.callerKey, body, nowMs: now() }),
      ...(secrets.accessClientId
        ? {
            'cf-access-client-id': secrets.accessClientId,
            'cf-access-client-secret': secrets.accessClientSecret,
          }
        : {}),
    },
    body,
  });
  assert.equal(
    response.status,
    200,
    `signer refused the request (HTTP ${response.status})`
  );
  const receipt = await response.json();

  // The receipt must be the one asked for, still current, and (when the pinned
  // public key is supplied) signed by it.
  assertReceiptFields(receipt, app, now());
  for (const field of [
    'app',
    'gitSha',
    'qaRunId',
    'qaEvidenceSha256',
    'verifiedAt',
  ]) {
    assert.equal(
      receipt[field],
      request[field],
      `receipt ${field} differs from the request`
    );
  }
  assert.deepEqual(
    receipt.gateway,
    request.gateway,
    'receipt gateway differs from the request'
  );
  assert.deepEqual(
    receipt.satellite,
    request.satellite,
    'receipt satellite differs from the request'
  );
  assert.equal(receipt.callback, `https://tuturuuu.com/${app}/verify-token`);
  if (args['public-key-file']) {
    const key = createPublicKey(readFileSync(args['public-key-file'], 'utf8'));
    assert.equal(key.asymmetricKeyType, 'ed25519');
    assert.ok(
      verify(
        null,
        mountAcceptancePayload(receipt),
        key,
        Buffer.from(receipt.signature, 'base64')
      ),
      'receipt signature did not verify against the supplied public key'
    );
  }
  const after = await readLive(app, config, readLiveWorker);
  assert.deepEqual(
    identityOf(after.gateway),
    request.gateway,
    'gateway deployment changed during the QA pass'
  );
  assert.deepEqual(
    identityOf(after.satellite),
    request.satellite,
    'satellite deployment changed during the QA pass'
  );

  let receipts = {};
  if (args['merge-file']) {
    receipts = JSON.parse(readFileSync(args['merge-file'], 'utf8'));
    assert.ok(
      receipts && typeof receipts === 'object' && !Array.isArray(receipts),
      'merge file must be a receipts object'
    );
    for (const [other, kept] of Object.entries(receipts)) {
      if (other === app || Date.parse(kept?.expiresAt) <= now())
        delete receipts[other];
    }
  }
  receipts[app] = receipt;
  assertReceiptSet(receipts);
  return `${JSON.stringify(receipts)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.stdout.write(
      await run({ argv: process.argv.slice(2), stdin: readFileSync(0, 'utf8') })
    );
  } catch (error) {
    // The message names the failed check; the signer's body and the secrets
    // are never echoed.
    console.error(
      `mount-acceptance-qa-client: ${error instanceof Error ? error.message : 'failed'}`
    );
    process.exitCode = 1;
  }
}
