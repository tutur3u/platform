#!/usr/bin/env node
/**
 * QA-pass client:
 *
 *   1. Before signed-in QA starts, capture the live 100%-serving gateway and
 *      satellite deployment identities (`--capture`):
 *
 *      node scripts/ci/mount-acceptance-qa-client.mjs --capture --app drive \
 *        < qa-client.secrets.json > pre-qa-snapshot.json
 *
 *   2. After signed-in QA finishes at `--qa-finished-at`, verify live
 *      deployments still match the pre-QA capture and predate `qaStartedAt`,
 *      ask the mount-acceptance signer for a /v3 receipt with
 *      `verifiedAt = qaFinishedAt`, check the receipt, re-verify live
 *      deployments, and print the receipts JSON for
 *      `VINEXT_MOUNT_ACCEPTANCE_RECEIPTS`:
 *
 *      node scripts/ci/mount-acceptance-qa-client.mjs \
 *        --app drive --git-sha <40 hex> --qa-run-id <id> \
 *        --pre-qa-snapshot pre-qa-snapshot.json \
 *        --qa-finished-at <ISO-8601 UTC> \
 *        --evidence-file <qa evidence file> \
 *        --signer-url https://<host>/v1/mount-acceptance/sign \
 *        [--public-key-file <spki pem>] [--merge-file <receipts json>] \
 *        < qa-client.secrets.json
 *
 * Secrets never appear in argv or the environment: stdin carries one JSON
 * object `{ "cfReadToken", "callerKey", "accessClientId"?, "accessClientSecret"? }`
 * (redirect a 0600 file into it). The client makes one signer request and no
 * retry. Output is JSON only; errors name the failed check and never echo a
 * secret or the signer's body.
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
  RECEIPT_MAX_QA_DURATION_MS,
} from './web-mount-receipt.mjs';
import {
  cloudflareMountRead,
  readServingWorker,
} from './web-mount-serving.mjs';

export const SIGN_PATH = '/v1/mount-acceptance/sign';
export const SNAPSHOT_SCHEMA = 'tuturuuu.mount-qa-pre-snapshot/v1';
const REQUEST_DOMAIN = 'ttr-mount-acceptance-signer-request-v1';
const AUDIENCE = 'tuturuuu-mount-acceptance-signer';
const GATEWAY = 'tuturuuu-gateway';
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/u;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const WORKER = /^[a-z][a-z0-9-]{0,62}$/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const MAX_EVIDENCE_BYTES = 64 * 1024 * 1024;
const MAX_VERIFIED_AGE_MS = 5 * 60 * 1000;

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** The two request headers the signer's `verifyRequestAuth` expects. */
export function requestHeaders({ callerKey, body, nowMs }) {
  assert.ok(
    typeof callerKey === 'string' && KEY_TEXT.test(callerKey),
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
  const values = { capture: false };
  const valueFlags = [
    'app',
    'git-sha',
    'qa-run-id',
    'pre-qa-snapshot',
    'qa-finished-at',
    'evidence-file',
    'signer-url',
    'public-key-file',
    'merge-file',
  ];
  for (let index = 0; index < argv.length;) {
    const raw = argv[index];
    if (raw === '--capture') {
      assert.ok(!values.capture, '--capture given twice');
      values.capture = true;
      index += 1;
      continue;
    }
    const name = raw?.replace(/^--/u, '');
    assert.ok(valueFlags.includes(name), `unknown argument ${raw}`);
    assert.ok(argv[index + 1] !== undefined, `${raw} needs a value`);
    assert.ok(!(name in values), `${raw} given twice`);
    values[name] = argv[index + 1];
    index += 2;
  }
  assert.ok(values.app, '--app is required');
  assert.ok(
    WEB_ACTIVATION_APPS.includes(values.app),
    'app is not a signed-in Wave 4 mount'
  );
  if (values.capture) {
    assert.deepEqual(
      Object.keys(values).sort(),
      ['app', 'capture'],
      '--capture accepts only --app'
    );
    return values;
  }
  for (const required of [
    'git-sha',
    'qa-run-id',
    'pre-qa-snapshot',
    'qa-finished-at',
    'evidence-file',
    'signer-url',
  ]) {
    assert.ok(values[required], `--${required} is required`);
  }
  assert.match(
    values['git-sha'],
    /^[a-f0-9]{40}$/u,
    'git SHA must be 40 lowercase hex'
  );
  assert.match(values['qa-run-id'], RUN_ID, 'QA run id format');
  assert.match(
    values['qa-finished-at'],
    TIMESTAMP,
    '--qa-finished-at must be an ISO-8601 UTC timestamp'
  );
  assert.ok(
    Number.isFinite(Date.parse(values['qa-finished-at'])),
    '--qa-finished-at is unparseable'
  );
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

export function parseSecrets(text, { requireCallerKey = true } = {}) {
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
  assert.ok(
    typeof secrets.cfReadToken === 'string' && secrets.cfReadToken.trim(),
    'cfReadToken is required'
  );
  if (requireCallerKey || secrets.callerKey !== undefined) {
    assert.ok(
      typeof secrets.callerKey === 'string' && KEY_TEXT.test(secrets.callerKey),
      'callerKey is required'
    );
  }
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

const liveIdentityOf = ({ serving }) => ({
  worker: serving.worker,
  deploymentId: serving.deploymentId,
  versionId: serving.versionId,
  deployedAt: serving.deployedAt,
});

function parseSnapshotIdentity(name, value, qaStartedMs) {
  assert.ok(
    value && typeof value === 'object' && !Array.isArray(value),
    `pre-QA snapshot ${name} identity is missing`
  );
  assert.match(
    value.worker ?? '',
    WORKER,
    `pre-QA snapshot bad ${name} worker`
  );
  assert.match(
    value.deploymentId ?? '',
    UUID,
    `pre-QA snapshot bad ${name} deployment id`
  );
  assert.match(
    value.versionId ?? '',
    UUID,
    `pre-QA snapshot bad ${name} version id`
  );
  assert.match(
    value.deployedAt ?? '',
    TIMESTAMP,
    `pre-QA snapshot bad ${name} deployedAt`
  );
  const deployedMs = Date.parse(value.deployedAt);
  assert.ok(
    Number.isFinite(deployedMs) && deployedMs <= qaStartedMs,
    `pre-QA snapshot ${name} deployment is newer than qaStartedAt`
  );
  return {
    worker: value.worker,
    deploymentId: value.deploymentId,
    versionId: value.versionId,
  };
}

export function parsePreQaSnapshot(text, app) {
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch {
    throw new Error('pre-QA snapshot must be valid JSON');
  }
  assert.ok(
    snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot),
    'pre-QA snapshot must be a JSON object'
  );
  assert.equal(
    snapshot.schema,
    SNAPSHOT_SCHEMA,
    `pre-QA snapshot schema must be ${SNAPSHOT_SCHEMA}`
  );
  assert.equal(snapshot.app, app, 'pre-QA snapshot targets another app');
  assert.match(
    snapshot.qaStartedAt ?? '',
    TIMESTAMP,
    'pre-QA snapshot qaStartedAt must be an ISO-8601 UTC timestamp'
  );
  const qaStartedMs = Date.parse(snapshot.qaStartedAt);
  assert.ok(
    Number.isFinite(qaStartedMs),
    'pre-QA snapshot qaStartedAt invalid'
  );
  return {
    qaStartedAt: snapshot.qaStartedAt,
    qaStartedMs,
    gateway: parseSnapshotIdentity('gateway', snapshot.gateway, qaStartedMs),
    satellite: parseSnapshotIdentity(
      'satellite',
      snapshot.satellite,
      qaStartedMs
    ),
  };
}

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

function assertMatchesCaptured(live, captured, phase) {
  for (const name of ['gateway', 'satellite']) {
    const deployedMs = Date.parse(live[name].serving.deployedAt);
    assert.ok(
      Number.isFinite(deployedMs) && deployedMs <= captured.qaStartedMs,
      `${name} deployment is newer than QA start`
    );
    assert.deepEqual(
      identityOf(live[name]),
      captured[name],
      `${name} deployment changed ${phase}`
    );
  }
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
  const secrets = parseSecrets(stdin, { requireCallerKey: !args.capture });
  const app = args.app;
  const readLiveWorker = read ?? cloudflareMountRead(secrets.cfReadToken);

  if (args.capture) {
    const live = await readLive(app, config, readLiveWorker);
    const startedMs = now();
    for (const name of ['gateway', 'satellite']) {
      const deployedMs = Date.parse(live[name].serving.deployedAt);
      assert.ok(
        Number.isFinite(deployedMs) && deployedMs <= startedMs,
        `${name} deployment timestamp is in the future`
      );
    }
    return `${JSON.stringify({
      schema: SNAPSHOT_SCHEMA,
      app,
      qaStartedAt: new Date(startedMs).toISOString(),
      gateway: liveIdentityOf(live.gateway),
      satellite: liveIdentityOf(live.satellite),
    })}\n`;
  }

  const captured = parsePreQaSnapshot(
    readFileSync(args['pre-qa-snapshot'], 'utf8'),
    app
  );
  const qaFinishedAt = args['qa-finished-at'];
  const qaFinishedMs = Date.parse(qaFinishedAt);
  const nowMs = now();
  assert.ok(
    captured.qaStartedMs <= qaFinishedMs &&
      qaFinishedMs - captured.qaStartedMs <= RECEIPT_MAX_QA_DURATION_MS,
    'QA finish time must be at or after QA start and within one hour'
  );
  assert.ok(qaFinishedMs <= nowMs, 'QA finish time cannot be in the future');
  assert.ok(
    nowMs - qaFinishedMs <= MAX_VERIFIED_AGE_MS,
    'QA finish time is older than the 5-minute signing window'
  );

  const evidence = readFileSync(args['evidence-file']);
  assert.ok(
    evidence.length > 0 && evidence.length <= MAX_EVIDENCE_BYTES,
    'QA evidence file is empty or too large'
  );
  const evidenceSha256 = createHash('sha256').update(evidence).digest('hex');

  const live = await readLive(app, config, readLiveWorker);
  assertMatchesCaptured(live, captured, 'since pre-QA capture');

  const request = {
    app,
    captured: {
      qaStartedAt: captured.qaStartedAt,
      gateway: captured.gateway,
      satellite: captured.satellite,
    },
    gateway: liveIdentityOf(live.gateway),
    satellite: liveIdentityOf(live.satellite),
    gitSha: args['git-sha'],
    qaRunId: args['qa-run-id'],
    qaEvidenceSha256: evidenceSha256,
    verifiedAt: qaFinishedAt,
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
  assert.equal(
    receipt.qaStartedAt,
    request.captured.qaStartedAt,
    'receipt qaStartedAt differs from the request'
  );
  assert.deepEqual(
    receipt.gateway,
    request.captured.gateway,
    'receipt gateway differs from the request'
  );
  assert.deepEqual(
    receipt.satellite,
    request.captured.satellite,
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
  assertMatchesCaptured(after, captured, 'while signing');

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
