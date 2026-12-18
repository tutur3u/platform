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

// Service binding name families the gateway reads. Each family has its own
// pairing rule below, so a binding outside them would reach a Worker with no
// rule at all.
const BINDING_FAMILIES =
  /^(?:MOUNT|APP|BUILD_INFO|WEB_FAMILY)_[A-Z][A-Z0-9_]*$/u;
const BUILD_INFO_ROUTES = JSON.parse(
  readFileSync(join(GATEWAY_DIR, 'src/build-info-routes.json'), 'utf8')
);

// Live Workers that the gateway mounts before their production publication
// admission, keyed by Worker and naming the fleet app. Their only public address
// is tuturuuu.com/<app>, where the admission's health probes have to reach them,
// so the mount comes first. An entry lifts only the held state, for
// that exact Worker under its own MOUNT_<APP> binding. Remove the entry when the
// app is admitted; the guard fails while an entry is no longer held.
const LIVE_PRE_ADMISSION_WORKERS = new Map([
  ['tuturuuu-whiteboards', 'whiteboards'],
]);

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
  const buildInfoRoutes = registry.buildInfoRoutes ?? BUILD_INFO_ROUTES;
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
  const boundBuildInfo = new Map();
  for (const entry of services) {
    const { binding, service } = entry ?? {};
    if (typeof binding !== 'string' || typeof service !== 'string') {
      problems.push(
        `malformed gateway service binding: ${JSON.stringify(entry)}`
      );
      continue;
    }
    if (!BINDING_FAMILIES.test(binding)) {
      problems.push(
        `${binding} is outside the gateway binding families MOUNT_, APP_, BUILD_INFO_ and WEB_FAMILY_`
      );
      continue;
    }
    if (binding.startsWith('MOUNT_')) {
      boundMountNames.add(binding);
    }
    if (binding.startsWith('BUILD_INFO_')) {
      boundBuildInfo.set(binding, service);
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
    const preAdmissionApp = LIVE_PRE_ADMISSION_WORKERS.get(service);
    if (preAdmissionApp && !isHeld) {
      problems.push(
        `${service} is admitted to production publication; remove it from LIVE_PRE_ADMISSION_WORKERS`
      );
    }
    const mountsBeforeAdmission =
      preAdmissionApp && binding === mountBindingFor(preAdmissionApp);
    if (isHeld && !mountsBeforeAdmission) {
      problems.push(
        `${binding} references held service ${service}; publish and admit it before binding in gateway`
      );
    }
  }

  const requiredBindings = new Set();
  for (const entry of mountedPaths) {
    const base = entry.replace(/\/\*$/u, '');
    const expectedBinding = mountBindingFor(base.slice(1));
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

  // A BUILD_INFO_<APP> binding serves exactly /<app>/api/build-info from
  // tuturuuu-<app>, and only while no MOUNT_<APP> serves that app.
  for (const [binding, service] of boundBuildInfo) {
    const name = binding.slice('BUILD_INFO_'.length);
    const app = name.toLowerCase().replace(/_/gu, '-');
    const routes = Object.entries(buildInfoRoutes)
      .filter(([, routeBinding]) => routeBinding === binding)
      .map(([path]) => path);
    if (routes.length !== 1 || routes[0] !== `/${app}/api/build-info`) {
      problems.push(
        `${binding} must route exactly /${app}/api/build-info in build-info-routes.json, not ${JSON.stringify(routes)}`
      );
    }
    if (service !== `tuturuuu-${app}`) {
      problems.push(
        `${binding} must reference tuturuuu-${app}, not ${service}`
      );
    }
    if (boundMountNames.has(`MOUNT_${name}`)) {
      problems.push(
        `${binding} duplicates MOUNT_${name}; the mount serves its own build-info`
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

test('the build-info route table and the gateway config bind the same Workers', () => {
  const bound = (config) =>
    (config.services ?? [])
      .map(({ binding }) => binding)
      .filter((binding) => binding.startsWith('BUILD_INFO_'))
      .sort();
  assert.deepEqual(
    bound(readCommittedConfig(false)),
    [...new Set(Object.values(BUILD_INFO_ROUTES))].sort()
  );
  assert.deepEqual(bound(readRedirectConfig(false)), []);
  assert.deepEqual(BUILD_INFO_ROUTES, {
    '/worlds/api/build-info': 'BUILD_INFO_WORLDS',
  });
});

test('rejects build-info bindings outside their one exact route and Worker', () => {
  const registry = {
    targets: new Map([
      ['tuturuuu-worlds', { app: 'worlds', fleetApp: 'worlds' }],
      ['tuturuuu-forms', { app: 'forms', fleetApp: 'forms' }],
    ]),
    fleet: { worlds: { class: 'serving' }, forms: { class: 'serving' } },
    exclusions: {},
    policy: {},
  };
  const check = (services, buildInfoRoutes, paths = '') =>
    gatewayServiceBindingProblems(
      { vars: { GATEWAY_MOUNTED_PATHS: paths }, services },
      { ...registry, buildInfoRoutes }
    );
  const worlds = { binding: 'BUILD_INFO_WORLDS', service: 'tuturuuu-worlds' };
  const exact = { '/worlds/api/build-info': 'BUILD_INFO_WORLDS' };
  assert.deepEqual(check([worlds], exact), []);
  for (const [services, routes, paths, pattern] of [
    [[worlds], {}, '', /exactly \/worlds\/api\/build-info/u],
    [[worlds], { '/worlds/api/x': 'BUILD_INFO_WORLDS' }, '', /exactly/u],
    [
      [worlds],
      { ...exact, '/worlds/api/other': 'BUILD_INFO_WORLDS' },
      '',
      /exactly/u,
    ],
    [
      [{ binding: 'BUILD_INFO_WORLDS', service: 'tuturuuu-forms' }],
      exact,
      '',
      /must reference tuturuuu-worlds, not tuturuuu-forms/u,
    ],
    [
      [worlds, { binding: 'MOUNT_WORLDS', service: 'tuturuuu-worlds' }],
      exact,
      '/worlds,/worlds/*',
      /duplicates MOUNT_WORLDS/u,
    ],
    [
      [{ binding: 'WORLDS', service: 'tuturuuu-worlds' }],
      {},
      '',
      /outside the gateway binding families/u,
    ],
    [
      [{ binding: 'PROBE_WORLDS', service: 'tuturuuu-worlds' }],
      {},
      '',
      /outside the gateway binding families/u,
    ],
  ]) {
    const problems = check(services, routes, paths);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], pattern);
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

test('the pre-admission exemption covers only the Whiteboards mount', () => {
  const mount = {
    binding: 'MOUNT_WHITEBOARDS',
    service: 'tuturuuu-whiteboards',
  };
  const check = (services, registry) =>
    gatewayServiceBindingProblems(
      {
        vars: {
          GATEWAY_MOUNTED_PATHS: services
            .filter(({ binding }) => binding.startsWith('MOUNT_'))
            .map(({ binding }) => `/${binding.slice(6).toLowerCase()}`)
            .join(','),
        },
        services,
      },
      { buildInfoRoutes: {}, ...registry }
    );
  assert.deepEqual(check([mount]), []);

  for (const [services, registry, pattern] of [
    // Another binding name, or another Worker under the mount's own name.
    [[{ ...mount, binding: 'APP_WHITEBOARDS' }], {}, /held service/u],
    [[{ ...mount, binding: 'MOUNT_BOARDS' }], {}, /held service/u],
    [
      [{ ...mount, service: 'tuturuuu-whiteboards-next' }],
      {},
      /not in the production/u,
    ],
    [[{ ...mount, service: 'tuturuuu-mind' }], {}, /tuturuuu-mind/u],
    // The planner exclusions and an inactive fleet entry still apply.
    [
      [mount],
      { exclusions: { whiteboards: 'excluded' } },
      /planner-excluded service tuturuuu-whiteboards/u,
    ],
    [
      [mount],
      { fleet: { whiteboards: { class: 'inactive', reason: 'retired' } } },
      /inactive service tuturuuu-whiteboards/u,
    ],
    // The entry goes away when the app is admitted to publication.
    [
      [mount],
      {
        fleet: { whiteboards: { class: 'active' } },
        policy: { whiteboards: { state: 'active' } },
      },
      /remove it from LIVE_PRE_ADMISSION_WORKERS/u,
    ],
  ]) {
    const problems = check(services, registry);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], pattern);
  }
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
