// The Research admission is protected by construction: the Worker it admits
// has no public route, custom domain, workers.dev or preview URL, the sealer
// rejects any emitted field outside its exact contract, and the standing
// admission names the serving-worker path only. The serving plan holds the
// Research Worker (liveMountGate) until the gateway serves /research and its
// build-info answers as research, so no publication reaches it while the
// mount is not live.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readCommittedConfig } from '../active-app-mounts.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import { plan } from './serving-workers.mjs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

function admission() {
  const out = execFileSync(
    'bun',
    [
      '--eval',
      `import { productionAppExclusions, productionPublicationExemptions, productionPublicationPolicy } from './tuturuuu.ci.ts';
       console.log(JSON.stringify({
         excluded: Object.hasOwn(productionAppExclusions, 'research'),
         exempted: Object.hasOwn(productionPublicationExemptions, 'research'),
         policy: productionPublicationPolicy.research,
       }));`,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return JSON.parse(out.trim().split('\n').at(-1));
}

/** Problems when the Research admission reaches past its gated serving path. */
export function admissionScopeProblems(policy) {
  const problems = [];
  if (policy?.state !== 'admitted') problems.push('not admitted');
  if (JSON.stringify(policy?.surfaces) !== '["frontend"]')
    problems.push(`surfaces ${JSON.stringify(policy?.surfaces)}`);
  const reason = String(policy?.reason ?? '');
  for (const required of [
    /^Research mounts at tuturuuu\.com\/research; /u,
    /\bserving-worker republication is held by liveMountGate until the gateway serves \/research live\b/u,
    /\b0% smoke and one-step version rollback$/u,
  ])
    if (!required.test(reason)) problems.push(`reason lacks ${required}`);
  if (
    /\b(?:custom domain|workers\.dev|research\.tuturuuu\.com|planner|workflow_dispatch)\b/iu.test(
      reason
    )
  )
    problems.push('reason widens the admission');
  return problems;
}

test('the Research Worker config has no public route, domain or preview URL', () => {
  const source = read('apps/research/void.config.ts');
  assert.match(source, /^ {4}name: 'tuturuuu-research',$/mu);
  assert.match(source, /^ {4}workers_dev: false,$/mu);
  assert.match(source, /^ {4}preview_urls: false,$/mu);
  assert.match(source, /^ {4}vars: \{ TUTURUUU_NOINDEX: '1' \},$/mu);
  assert.match(source, /^ {2}remote: false,$/mu);
  // Exactly the reviewed Worker keys: a route, custom domain or other
  // public entry point is a new key and fails here.
  const keys = [...source.matchAll(/^ {4}([a-z_]+):/gmu)].map((m) => m[1]);
  assert.deepEqual(keys, [
    'name',
    'main',
    'compatibility_date',
    'compatibility_flags',
    'workers_dev',
    'preview_urls',
    'vars',
    'assets',
    'observability',
  ]);
  assert.doesNotMatch(
    source,
    /\b(?:routes?|custom_domain|zone_name|zone_id)\s*:/u
  );
});

test('the sealer pins the same identity and rejects any other emitted field', () => {
  const sealer = read('scripts/ci/research-native-artifact.py');
  assert.match(sealer, /^ {4}"name": "tuturuuu-research",$/mu);
  assert.match(sealer, /^ {4}"workers_dev": False,$/mu);
  assert.match(sealer, /^ {4}"preview_urls": False,$/mu);
  assert.match(sealer, /^ {4}"vars": \{"TUTURUUU_NOINDEX": "1"\},$/mu);
  assert.match(sealer, /^ {4}"services": \[\],$/mu);
  const base = read('scripts/ci/apps-native-artifact.py');
  assert.match(base, /"unreviewed emitted config field"/u);
  assert.doesNotMatch(base, /"(?:routes?|custom_domain)"\s*:/u);
});

test('the standing admission names the gated serving path only', () => {
  const { excluded, exempted, policy } = admission();
  assert.equal(excluded, false);
  // An automatic serving route needs no exemption record.
  assert.equal(exempted, false);
  assert.deepEqual(admissionScopeProblems(policy), []);
  assert.deepEqual(PRODUCTION_FLEET.research, {
    class: 'auto',
    worker: 'tuturuuu-research',
    identity: 'https://tuturuuu.com/research/api/build-info',
    liveMountGate: '/research',
  });
});

test('a widened or ungated admission fails the scope check', () => {
  const { policy } = admission();
  for (const widened of [
    { ...policy, state: 'held' },
    { ...policy, surfaces: ['frontend', 'api'] },
    {
      ...policy,
      reason: policy.reason.replace(' is held by liveMountGate', ''),
    },
    {
      ...policy,
      reason: policy.reason.replace('/research live', '/research'),
    },
    {
      ...policy,
      reason: policy.reason.replace(', with 0% smoke', ''),
    },
    {
      ...policy,
      reason: policy.reason.replace(
        'Research mounts at tuturuuu.com/research',
        'Research mounts at research.tuturuuu.com'
      ),
    },
    { ...policy, reason: `${policy.reason} or a planner run` },
    { ...policy, reason: `${policy.reason} and its custom domain` },
  ])
    assert.notDeepEqual(
      admissionScopeProblems(widened),
      [],
      JSON.stringify(widened)
    );
});

test('nothing routes public traffic to the Research Worker', async () => {
  assert.equal(SERVING_WORKERS.research?.liveMountGate, '/research');
  const held = [];
  const stale = await plan('a'.repeat(40), {
    only: 'research',
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
    sleep: async () => {},
    log: (line) => held.push(line),
  });
  assert.deepEqual(stale, []);
  assert.deepEqual(held, ['held: research waits for the live /research mount']);
  for (const active of [false, true]) {
    const config = readCommittedConfig(active);
    const paths = String(config.vars?.GATEWAY_MOUNTED_PATHS ?? '').split(',');
    assert.equal(
      paths.some((path) => /^\/research(?:\/|$)/u.test(path.trim())),
      false
    );
    assert.equal(
      (config.services ?? []).some(
        (service) =>
          service.binding === 'MOUNT_RESEARCH' ||
          service.service === 'tuturuuu-research'
      ),
      false
    );
  }
});
