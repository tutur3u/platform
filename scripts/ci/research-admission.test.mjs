// The Research admission is protected by construction: the Worker it admits
// has no public route, custom domain, workers.dev or preview URL, the sealer
// rejects any emitted field outside its exact contract, and the admission
// names exactly the tuturuuu-research Worker, its sealed artifact and its
// dispatch-only workflow. Research is no serving Worker and has no gateway
// mount, so nothing routes public traffic to it while routing is off.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readCommittedConfig } from '../active-app-mounts.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';
import { researchPublicationOpen } from './research-publication-window.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

function admission() {
  const out = execFileSync(
    'bun',
    [
      '--eval',
      `import { productionAppExclusions, productionPublicationExemptions, researchPublicationPolicy } from './tuturuuu.ci.ts';
       console.log(JSON.stringify({
         excluded: Object.hasOwn(productionAppExclusions, 'research'),
         exemption: productionPublicationExemptions.research,
         policy: researchPublicationPolicy(new Date('2026-12-06T09:00:00+07:00')),
       }));`,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return JSON.parse(out.trim().split('\n').at(-1));
}

/** Problems when a Research admission record reaches past its one Worker. */
export function admissionScopeProblems(policy) {
  const problems = [];
  if (policy?.state !== 'admitted') problems.push('not admitted');
  if (JSON.stringify(policy?.surfaces) !== '["frontend"]')
    problems.push(`surfaces ${JSON.stringify(policy?.surfaces)}`);
  const reason = String(policy?.reason ?? '');
  for (const required of [
    /^tuturuuu-research Worker only, /u,
    /\bsealed research-worker-<sha> artifact\b/u,
    /\bresearch-cloudflare\.yaml workflow_dispatch at an exact main SHA\b/u,
    /\bgateway mount stays dormant until RESEARCH_ROUTING_ENABLED is true$/u,
  ])
    if (!required.test(reason)) problems.push(`reason lacks ${required}`);
  if (
    /\b(?:route|custom domain|workers\.dev|serving-worker|planner)\b/iu.test(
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

test('the admission names exactly the Research Worker, artifact and workflow', () => {
  const { excluded, exemption, policy } = admission();
  assert.equal(excluded, false);
  assert.deepEqual(admissionScopeProblems(policy), []);
  assert.deepEqual(exemption, {
    reason:
      'Research routing stays off; the Worker is published by hand from its sealed artifact and has no automatic publisher',
    owner: 'vhpx',
    approvedOn: '2026-12-06',
    source: 'none',
  });
  assert.deepEqual(
    PRODUCTION_FLEET.research,
    researchPublicationOpen()
      ? {
          class: 'manual',
          slice: 'Research routing on (serving-worker republication)',
          until: '2026-12-20',
          identity: null,
          workflow: 'research-cloudflare.yaml',
        }
      : PRODUCTION_FLEET.research.class === 'held'
        ? PRODUCTION_FLEET.research
        : { class: 'held' }
  );
});

test('a widened admission fails the scope check', () => {
  const { policy } = admission();
  for (const widened of [
    { ...policy, surfaces: ['frontend', 'api'] },
    {
      ...policy,
      reason: policy.reason.replace('tuturuuu-research Worker only, ', ''),
    },
    {
      ...policy,
      reason: policy.reason.replace('tuturuuu-research', 'tuturuuu-*'),
    },
    {
      ...policy,
      reason: policy.reason.replace('research-worker-<sha>', 'any'),
    },
    { ...policy, reason: policy.reason.replace(' workflow_dispatch', ' push') },
    {
      ...policy,
      reason: `${policy.reason} and its research.tuturuuu.com route`,
    },
    {
      ...policy,
      reason: policy.reason.replace(
        'dispatch at',
        'dispatch or planner run at'
      ),
    },
  ])
    assert.notDeepEqual(
      admissionScopeProblems(widened),
      [],
      JSON.stringify(widened)
    );
});

test('nothing routes public traffic to the Research Worker', () => {
  assert.equal(Object.hasOwn(SERVING_WORKERS, 'research'), false);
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
