// The upload gate forwards Cloudflare calls only for listed Workers; every
// Worker the satellite publisher can publish must be one of them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSatelliteUpstreamUrl } from './satellite-upload-gate.mjs';
import { SATELLITE_WORKERS } from './satellite-workers-production.mjs';

const account = 'a'.repeat(32);
const object = (worker) =>
  `/client/v4/accounts/${account}/workers/workers/${worker}`;
const read = (worker) =>
  resolveSatelliteUpstreamUrl(object(worker), 'GET', { account, worker });

test('every satellite publisher Worker passes the upload gate', () => {
  const workers = Object.values(SATELLITE_WORKERS).map(({ worker }) => worker);
  for (const worker of [
    'docs-app',
    'sheets',
    'slides',
    'external',
    'cms-renderer',
  ])
    assert.ok(workers.includes(`tuturuuu-${worker}`), worker);
  for (const worker of workers)
    assert.equal(read(worker)?.kind, 'read', worker);
});

test('near-miss Worker names stay refused', () => {
  for (const worker of [
    'tuturuuu-docs',
    'tuturuuu-docs-app-staging',
    'tuturuuu-sheet',
    'tuturuuu-slides-x',
    'tuturuuu-external-staging',
    'tuturuuu-cms-renderer-staging',
    'tuturuuu-cms-render',
    'tuturuuu-external-vite-staging',
    'external',
    'tuturuuu-',
  ])
    assert.equal(read(worker), null, worker);
});
