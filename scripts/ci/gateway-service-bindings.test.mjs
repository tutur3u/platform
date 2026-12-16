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

// Shrink-only allowlist of already-live legacy Workers whose native cutover is
// held in the publication policy (`tuturuuu-contacts`). Never add an
// unpublished Worker here.
const EXISTING_LIVE_HELD_WORKERS = new Set(['contacts']);

// Live Workers that the gateway mounts before their production publication
// admission, keyed by Worker and naming the fleet app. Their serving round
// reads tuturuuu.com/<app>/api/build-info, which only resolves once the
// gateway routes the mount, so the mount comes first. Remove an entry when
// the app is admitted; the guard fails while an entry is also admitted.
// An entry exempts only the exact Worker name under its own MOUNT_<APP>
// binding, and only from the publication target set and the hold; the
// planner exclusions still apply.
const LIVE_PRE_ADMISSION_WORKERS = new Map([['tuturuuu-wiki', 'wiki']]);

function mountBindingFor(app) {
  return `MOUNT_${app.replace(/-/gu, '_').toUpperCase()}`;
}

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

  for (const worker of LIVE_PRE_ADMISSION_WORKERS.keys()) {
    if (targets.has(worker)) {
      problems.push(
        `${worker} is admitted to production publication; remove it from LIVE_PRE_ADMISSION_WORKERS`
      );
    }
  }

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

    const listedApp = LIVE_PRE_ADMISSION_WORKERS.get(service);
    const preAdmissionApp =
      listedApp && binding === mountBindingFor(listedApp)
        ? listedApp
        : undefined;
    const target =
      targets.get(service) ??
      (preAdmissionApp
        ? { app: preAdmissionApp, fleetApp: preAdmissionApp }
        : undefined);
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
    if (
      isHeld &&
      !preAdmissionApp &&
      !EXISTING_LIVE_HELD_WORKERS.has(target.fleetApp)
    ) {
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

test('the pre-admission exemption names exactly the live Wiki Worker', () => {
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

test('a pre-admission entry fails the guard once its Worker is admitted, bound or not', () => {
  const config = {
    vars: { GATEWAY_MOUNTED_PATHS: '/wiki,/wiki/*' },
    services: [{ binding: 'MOUNT_WIKI', service: 'tuturuuu-wiki' }],
  };
  assert.deepEqual(
    gatewayServiceBindingProblems(config, { targets: new Map() }),
    []
  );
  const admitted = new Map([
    ['tuturuuu-wiki', { app: 'wiki', fleetApp: 'wiki' }],
  ]);
  for (const candidate of [config, { vars: {}, services: [] }]) {
    const problems = gatewayServiceBindingProblems(candidate, {
      targets: admitted,
    });
    assert.ok(
      problems.some((problem) =>
        /^tuturuuu-wiki is admitted.*remove it from LIVE_PRE_ADMISSION_WORKERS/u.test(
          problem
        )
      ),
      JSON.stringify(problems)
    );
  }
});

test('the pre-admission exemption is exactly MOUNT_WIKI on the live Wiki Worker', () => {
  assert.deepEqual(
    [...LIVE_PRE_ADMISSION_WORKERS],
    [['tuturuuu-wiki', 'wiki']]
  );
  const committed = listGatewayWorkerConfigFiles().map(({ path }) =>
    parseJsonc(readFileSync(path, 'utf8'))
  );
  for (const [worker, app] of LIVE_PRE_ADMISSION_WORKERS) {
    assert.ok(
      committed.some((config) =>
        (config.services ?? []).some(
          (entry) =>
            entry.service === worker && entry.binding === mountBindingFor(app)
        )
      ),
      `${worker} is exempt but no committed gateway config binds it`
    );
  }

  const refused = (services, registry) =>
    gatewayServiceBindingProblems(
      {
        vars: {
          GATEWAY_MOUNTED_PATHS: services
            .filter(({ binding }) => binding.startsWith('MOUNT_'))
            .map(({ binding }) => {
              const base = `/${binding.slice('MOUNT_'.length).toLowerCase().replace(/_/gu, '-')}`;
              return `${base},${base}/*`;
            })
            .join(','),
        },
        services,
      },
      { targets: new Map(), ...registry }
    );
  for (const services of [
    [{ binding: 'MOUNT_WIKI_STAGING', service: 'tuturuuu-wiki-staging' }],
    [{ binding: 'MOUNT_WIKI', service: 'tuturuuu-wiki-staging' }],
    [{ binding: 'APP_WIKI', service: 'tuturuuu-wiki' }],
    [{ binding: 'MOUNT_DOCS', service: 'tuturuuu-wiki' }],
  ]) {
    assert.equal(refused(services).length, 1, JSON.stringify(services));
    assert.match(
      refused(services)[0],
      /not in the production publication target set/u
    );
  }
  const wiki = [{ binding: 'MOUNT_WIKI', service: 'tuturuuu-wiki' }];
  assert.deepEqual(refused(wiki), []);
  assert.match(
    refused(wiki, {
      fleet: { wiki: { class: 'inactive', reason: 'gone' } },
    })[0],
    /inactive service tuturuuu-wiki/u
  );
  assert.match(
    refused(wiki, { exclusions: { wiki: 'not deployable' } })[0],
    /planner-excluded service tuturuuu-wiki/u
  );
  assert.match(
    refused(wiki, { fleet: {} })[0],
    /tuturuuu-wiki \(wiki\), which has no production fleet entry/u
  );
});
