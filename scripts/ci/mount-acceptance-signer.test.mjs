// The signer Worker (apps/mount-acceptance-signer) and the publish verifier
// share no code: this suite fails when their allowlist, domain, lifetime or
// field formats drift apart, and when the signer's profile stops being dark.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  WEB_ACTIVATION_APPS,
  gatewayConfigPath,
  parseJsonc,
} from '../active-app-mounts.mjs';
import { APEX_MIGRATION } from '../apex-migration.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';
import {
  MOUNT_ACCEPTANCE_DOMAIN,
  RECEIPT_MAX_LIFETIME_MS,
} from './web-mount-receipt.mjs';

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const allowlist = read('apps/mount-acceptance-signer/src/allowlist.ts');
const receipt = read('apps/mount-acceptance-signer/src/receipt.ts');
const gateway = parseJsonc(read(gatewayConfigPath));

const signerWorkers = Object.fromEntries(
  [...allowlist.matchAll(/^ {2}(\w+): '([a-z0-9-]+)',$/gmu)].map((m) => [
    m[1],
    m[2],
  ])
);

test('the signer allowlist is exactly the signed-in Wave 4 apps', () => {
  assert.deepEqual(Object.keys(signerWorkers).sort(), [...WEB_ACTIVATION_APPS]);
});

test('each allowlisted Worker is the one the gateway or the apex plan mounts', () => {
  for (const [app, worker] of Object.entries(signerWorkers)) {
    const committed = gateway.services?.find(
      ({ binding }) => binding === `MOUNT_${app.toUpperCase()}`
    )?.service;
    assert.equal(
      worker,
      committed ?? APEX_MIGRATION.mounts[app],
      `${app}: signer Worker differs from the committed mount`
    );
  }
  assert.match(allowlist, /GATEWAY_WORKER = 'tuturuuu-gateway'/u);
});

test('the signer and the verifier agree on the domain, lifetime and formats', () => {
  assert.equal(
    /RECEIPT_DOMAIN = '([^']+)'/u.exec(receipt)?.[1],
    MOUNT_ACCEPTANCE_DOMAIN
  );
  assert.equal(
    Number(
      /RECEIPT_LIFETIME_MS = (\d+) \* (\d+) \* (\d+)/u
        .exec(receipt)
        ?.slice(1)
        .reduce((product, part) => product * Number(part), 1)
    ),
    RECEIPT_MAX_LIFETIME_MS
  );
  for (const pattern of [
    '/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u',
    '/^[a-f0-9]{40}$/u',
    '/^[a-f0-9]{64}$/u',
    '/^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u',
    '/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$/u',
  ]) {
    assert.ok(receipt.includes(pattern), `signer lost the format ${pattern}`);
    assert.ok(
      read('scripts/ci/web-mount-receipt.mjs').includes(pattern),
      `verifier lost the format ${pattern}`
    );
  }
});

test('the signer is registered, held, and shipped dark', () => {
  assert.equal(PRODUCTION_FLEET['mount-acceptance-signer']?.class, 'manual');
  const config = read('apps/mount-acceptance-signer/cloudflare.config.ts')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  assert.match(config, /workersDev: false/u);
  assert.match(config, /previewUrls: false/u);
  assert.doesNotMatch(config, /\broutes?\b|domains?\s*:/u);
  for (const dockerfile of [
    'web',
    'hive',
    'hive-realtime',
    'meet-realtime',
    'chat-realtime',
    'supermemory',
  ]) {
    assert.match(
      read(`apps/${dockerfile}/Dockerfile`),
      /COPY apps\/mount-acceptance-signer\/package\.json/u,
      `${dockerfile} Dockerfile does not copy the signer package`
    );
  }
});
