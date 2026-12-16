import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  productionAppExclusions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import {
  cloudflareProductionTargets,
  vercelWorkflowTargets,
} from '../../tuturuuu.ts';
import {
  parseJsonc,
  readCommittedConfig,
  readRedirectConfig,
} from '../active-app-mounts.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';
import { SATELLITE_WORKERS } from './satellite-workers-production.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

const GATEWAY_DIR = fileURLToPath(
  new URL('../../apps/gateway', import.meta.url)
);

export function listGatewayWorkerConfigFiles(dir = GATEWAY_DIR) {
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.jsonc'))
    .sort()
    .map((entry) => ({
      name: entry,
      path: join(dir, entry),
    }));
}

function buildPublishedTargetMap() {
  const targets = new Map();
  for (const [app, config] of [
    ...Object.entries(SERVING_WORKERS),
    ...Object.entries(SATELLITE_WORKERS),
  ]) {
    if (!targets.has(config.worker)) {
      targets.set(config.worker, { app, fleetApp: app });
    }
  }
  for (const entry of [
    ...cloudflareProductionTargets,
    ...vercelWorkflowTargets,
  ]) {
    const worker = `tuturuuu-${entry.app}`;
    const fleetApp = entry.appPath.startsWith('apps/')
      ? entry.appPath.slice('apps/'.length)
      : entry.app;
    if (!targets.has(worker)) {
      targets.set(worker, { app: entry.app, fleetApp });
    }
  }
  return targets;
}

/**
 * Verifies every service binding in a gateway Worker config references a Worker
 * admitted to production publication, every mounted path pairs with its
 * service binding, and every active subdomain redirect app has a matching
 * APP_<APP> binding so deploys never fail on an unpublished Worker.
 */
export function gatewayServiceBindingProblems(config, registry = {}) {
  const targets = registry.targets ?? buildPublishedTargetMap();
  const fleet = registry.fleet ?? PRODUCTION_FLEET;
  const exclusions = registry.exclusions ?? productionAppExclusions;
  const policy = registry.policy ?? productionPublicationPolicy;
  const problems = [];

  const services = Array.isArray(config?.services) ? config.services : [];
  const mountedPaths = String(config?.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const redirectApps = String(config?.vars?.SUBDOMAIN_REDIRECT_APPS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const boundMountNames = new Set();
  const boundAppNames = new Set();
  for (const entry of services) {
    const { binding, service } = entry ?? {};
    if (typeof binding !== 'string' || typeof service !== 'string') {
      problems.push(
        `malformed gateway service binding: ${JSON.stringify(entry)}`
      );
      continue;
    }
    if (binding.startsWith('MOUNT_')) {
      boundMountNames.add(binding);
    }
    if (binding.startsWith('APP_')) {
      boundAppNames.add(binding);
    }

    const target = targets.get(service);
    if (!target) {
      problems.push(
        `${binding} references ${service}, which is not in the production publication target set`
      );
      continue;
    }

    const fleetEntry = fleet[target.fleetApp];
    if (!fleetEntry) {
      problems.push(
        `${binding} references ${service} (${target.fleetApp}), which has no production fleet entry`
      );
      continue;
    }
    if (fleetEntry.class === 'inactive') {
      problems.push(
        `${binding} references inactive service ${service} (${fleetEntry.reason})`
      );
      continue;
    }
    if (
      Object.hasOwn(exclusions, target.app) ||
      Object.hasOwn(exclusions, target.fleetApp)
    ) {
      problems.push(
        `${binding} references planner-excluded service ${service}; publish it before binding in gateway`
      );
      continue;
    }

    const policyState =
      policy[target.app]?.state ?? policy[target.fleetApp]?.state;
    const isHeld = fleetEntry.class === 'held' || policyState === 'held';
    if (isHeld) {
      problems.push(
        `${binding} references held service ${service}; publish and admit it before binding in gateway`
      );
    }
  }

  const requiredBindings = new Set();
  for (const entry of mountedPaths) {
    const base = entry.replace(/\/\*$/u, '');
    const expectedBinding = `MOUNT_${base.slice(1).replace(/-/gu, '_').toUpperCase()}`;
    requiredBindings.add(expectedBinding);
    if (!boundMountNames.has(expectedBinding)) {
      problems.push(
        `GATEWAY_MOUNTED_PATHS lists ${entry} without service binding ${expectedBinding}`
      );
    }
  }
  for (const binding of boundMountNames) {
    if (!requiredBindings.has(binding)) {
      problems.push(
        `service binding ${binding} has no matching path in GATEWAY_MOUNTED_PATHS`
      );
    }
  }

  for (const app of redirectApps) {
    const expectedBinding = `APP_${app.replace(/-/gu, '_').toUpperCase()}`;
    if (!boundAppNames.has(expectedBinding)) {
      problems.push(
        `SUBDOMAIN_REDIRECT_APPS lists ${app} without service binding ${expectedBinding}`
      );
    }
  }

  return problems;
}

test('every committed gateway Worker config binds only Workers admitted to production publication', () => {
  const configs = listGatewayWorkerConfigFiles();
  assert.ok(
    configs.length >= 2,
    `expected at least 2 gateway Worker configs, found ${configs.length}`
  );
  for (const { name, path } of configs) {
    const parsed = parseJsonc(readFileSync(path, 'utf8'));
    assert.deepEqual(
      gatewayServiceBindingProblems(parsed),
      [],
      `unexpected service binding problems in apps/gateway/${name}`
    );
  }
});

test('rejects binding an excluded or held unpublished Worker such as tuturuuu-parley', () => {
  const committed = readCommittedConfig(false);
  const withUnpublishedParley = {
    ...committed,
    vars: {
      ...committed.vars,
      GATEWAY_MOUNTED_PATHS: `${committed.vars.GATEWAY_MOUNTED_PATHS},/parley,/parley/*`,
    },
    services: [
      ...committed.services,
      { binding: 'MOUNT_PARLEY', service: 'tuturuuu-parley' },
    ],
  };
  const problems = gatewayServiceBindingProblems(withUnpublishedParley);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /MOUNT_PARLEY.*tuturuuu-parley/u);
});

test('rejects unpublished APP_MIND and APP_HIVE bindings and unbound redirect apps in the subdomain-redirect config', () => {
  const redirect = readRedirectConfig(false);
  assert.deepEqual(gatewayServiceBindingProblems(redirect), []);

  const withUnpublishedRedirectBindings = {
    ...redirect,
    vars: {
      ...redirect.vars,
      SUBDOMAIN_REDIRECT_APPS: `${redirect.vars.SUBDOMAIN_REDIRECT_APPS},ghost`,
    },
    services: [
      ...redirect.services,
      { binding: 'APP_MIND', service: 'tuturuuu-mind' },
      { binding: 'APP_HIVE', service: 'tuturuuu-hive' },
    ],
  };
  const problems = gatewayServiceBindingProblems(
    withUnpublishedRedirectBindings
  );
  assert.equal(problems.length, 3);
  assert.match(problems[0], /APP_MIND.*tuturuuu-mind/u);
  assert.match(problems[1], /APP_HIVE.*tuturuuu-hive/u);
  assert.match(problems[2], /SUBDOMAIN_REDIRECT_APPS.*ghost.*APP_GHOST/u);
});

test('rejects binding an unknown Worker or an orphan mount path', () => {
  const problems = gatewayServiceBindingProblems({
    vars: { GATEWAY_MOUNTED_PATHS: '/ghost,/ghost/*,/orphan' },
    services: [{ binding: 'MOUNT_GHOST', service: 'tuturuuu-ghost' }],
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /MOUNT_GHOST.*tuturuuu-ghost/u);
  assert.match(problems[1], /\/orphan.*MOUNT_ORPHAN/u);
});

test('a near-miss Worker beside the admitted Wiki stays refused', () => {
  const committed = readCommittedConfig(false);
  const withNearMiss = {
    ...committed,
    vars: {
      ...committed.vars,
      GATEWAY_MOUNTED_PATHS: `${committed.vars.GATEWAY_MOUNTED_PATHS},/wikix,/wikix/*`,
    },
    services: [
      ...committed.services,
      { binding: 'MOUNT_WIKIX', service: 'tuturuuu-wikix' },
    ],
  };
  const problems = gatewayServiceBindingProblems(withNearMiss);
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /MOUNT_WIKIX.*tuturuuu-wikix.*not in the production publication target set/u
  );
});

test('a target without a fleet entry, an inactive one, or a held one stays refused', () => {
  const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
  const registry = {
    targets: new Map(
      names.map((app) => [`tuturuuu-${app}`, { app, fleetApp: app }])
    ),
    fleet: {
      bravo: { class: 'inactive', reason: 'retired' },
      charlie: { class: 'held' },
      delta: { class: 'auto' },
      echo: { class: 'auto' },
    },
    exclusions: {},
    policy: { delta: { state: 'held' }, echo: { state: 'enabled' } },
  };
  const problems = gatewayServiceBindingProblems(
    {
      vars: {
        GATEWAY_MOUNTED_PATHS: names
          .flatMap((app) => [`/${app}`, `/${app}/*`])
          .join(','),
      },
      services: names.map((app) => ({
        binding: `MOUNT_${app.toUpperCase()}`,
        service: `tuturuuu-${app}`,
      })),
    },
    registry
  );
  assert.deepEqual(problems, [
    'MOUNT_ALPHA references tuturuuu-alpha (alpha), which has no production fleet entry',
    'MOUNT_BRAVO references inactive service tuturuuu-bravo (retired)',
    'MOUNT_CHARLIE references held service tuturuuu-charlie; publish and admit it before binding in gateway',
    'MOUNT_DELTA references held service tuturuuu-delta; publish and admit it before binding in gateway',
  ]);
});
