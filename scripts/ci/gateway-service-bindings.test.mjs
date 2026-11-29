import assert from 'node:assert/strict';
import test from 'node:test';
import {
  productionAppExclusions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import {
  cloudflareProductionTargets,
  vercelWorkflowTargets,
} from '../../tuturuuu.ts';
import { readCommittedConfig } from '../active-app-mounts.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

// Shrink-only allowlist of already-live legacy Workers whose native cutover is
// held in the publication policy. Never add an unpublished Worker here.
const EXISTING_LIVE_HELD_WORKERS = new Set(['contacts']);

function buildPublishedTargetMap() {
  const targets = new Map();
  for (const [app, config] of Object.entries(SERVING_WORKERS)) {
    targets.set(config.worker, { app, fleetApp: app });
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
 * Verifies every service binding in the gateway config references a Worker
 * admitted to production publication, and every mounted path pairs with its
 * service binding so deploys never fail on an unpublished Worker.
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

  const boundMountNames = new Set();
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
    if (isHeld && !EXISTING_LIVE_HELD_WORKERS.has(target.fleetApp)) {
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

  return problems;
}

test('committed gateway config binds only Workers admitted to production publication', () => {
  const committed = readCommittedConfig(false);
  assert.deepEqual(gatewayServiceBindingProblems(committed), []);
});

test('rejects binding an excluded or held unpublished Worker such as tuturuuu-worlds', () => {
  const committed = readCommittedConfig(false);
  const withUnpublishedWorlds = {
    ...committed,
    vars: {
      ...committed.vars,
      GATEWAY_MOUNTED_PATHS: `${committed.vars.GATEWAY_MOUNTED_PATHS},/worlds,/worlds/*`,
    },
    services: [
      ...committed.services,
      { binding: 'MOUNT_WORLDS', service: 'tuturuuu-worlds' },
    ],
  };
  const problems = gatewayServiceBindingProblems(withUnpublishedWorlds);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /MOUNT_WORLDS.*tuturuuu-worlds/u);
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
