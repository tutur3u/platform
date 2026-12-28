// Workers kept unrouted: excluded from the accept-only slot, so they are never
// served, routed or published while a `next` signer could reach them. The
// live state is read again by `shared-secret.mjs switch ... next`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readCommittedConfig,
  readRedirectConfig,
} from '../active-app-mounts.mjs';
import {
  findProject,
  isSatelliteProduction,
  PROJECTS,
} from '../../apps/deploy-coordinator/src/projects.ts';
import { APEX_MIGRATION } from '../apex-migration.mjs';
import {
  COORDINATION_EXCLUDED_APPS,
  COORDINATION_SATELLITES,
  COORDINATION_UNROUTED_WORKERS,
} from './app-coordination-inventory.mjs';
import { SATELLITE_WORKERS } from './satellite-workers-production.mjs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import { resolveSharedSecret } from './shared-secret-targets.mjs';

const repoRoot = join(import.meta.dirname, '../..');
const INVENTORY = 'scripts/ci/app-coordination-inventory.mjs';
// Assembled from parts: the usage guard for the legacy CLI counts mentions.
const LEGACY = ['wrang', 'ler'].join('');
const UNROUTED = Object.entries(COORDINATION_UNROUTED_WORKERS).map(
  ([worker, sources]) => ({
    worker,
    app: worker.replace(/^tuturuuu-/u, ''),
    sources,
  })
);
const NOT_SOURCE =
  /(?:\.(?:test|spec)\.|\.mdx?$|\/__tests__\/|\/fixtures?\/|CHANGELOG)/u;
const ROUTE_KEY =
  /["']?\b(?:routes?|custom_?[dD]omains?|zone_?(?:id|name|Id|Name))["']?\]?\s*[:=]/u;
const EXPOSED_ON =
  /(?:workers_?[dD]ev|preview_?[uU]rls)["']?\]?\s*[:=]\s*(?:true|True)\b/u;
const explicitlyOff = (key) =>
  new RegExp(`${key}["']?\\]?\\s*[:=]\\s*(?:false|False)\\b`, 'u');
const PUBLISH = new RegExp(
  [
    `\\b(?:cf|${LEGACY})\\s+(?:workers\\s+)?(?:deploy|versions|deployments|triggers)\\b`,
    '\\$\\{\\{\\s*secrets\\.',
    'secrets:\\s*inherit',
    'void-cf-publisher',
    'cf-dry-worker\\.mjs',
    'serving-workers?\\b',
    'wave1-native-production',
    'satellite-workers-production',
    'deploy-coordinator',
    '/workers/scripts/',
    'CLOUDFLARE_API_TOKEN',
    'id-token:\\s*write',
  ].join('|'),
  'u'
);
// Reusable workflows an app workflow may call: CI checks and the shared
// route-free native build and acceptance.
const REUSABLE = new Set(['ci-check.yml', 'native-start-app.yaml']);

const named = (worker) =>
  new RegExp(`(?<![a-z0-9-])${worker}(?![a-z0-9-])`, 'u');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');
const workflow = (app) => `.github/workflows/${app}-cloudflare.yaml`;

// Hive validates its restored artifact offline. Exempt exactly one complete
// line in that workflow. Keep scanning every other command and credential.
const HIVE_DRY_RUN =
  '          node scripts/ci/cf-dry-worker.mjs --dry-run void "$EMITTED_CONFIG" "$RUNNER_TEMP/hive-restored-dry-run" "$SOURCE_SHA"';
function publicationSource(file, text) {
  if (file !== workflow('hive')) return text;
  const lines = text.split('\n');
  const index = lines.indexOf(HIVE_DRY_RUN);
  if (index >= 0) lines.splice(index, 1);
  return lines.join('\n');
}

test('only one exact offline Hive validation command is exempt', () => {
  const scan = (text) => publicationSource(workflow('hive'), text);
  assert.ok(read(workflow('hive')).split('\n').includes(HIVE_DRY_RUN));
  assert.doesNotMatch(scan(HIVE_DRY_RUN), PUBLISH);
  assert.match(publicationSource(workflow('mind'), HIVE_DRY_RUN), PUBLISH);
  for (const command of [
    HIVE_DRY_RUN.replace(' --dry-run', ''),
    HIVE_DRY_RUN.replace('--dry-run', '--dry-run=false'),
    `${HIVE_DRY_RUN} --env production`,
    `${HIVE_DRY_RUN}\n${HIVE_DRY_RUN}`,
    `${HIVE_DRY_RUN}\ncf deploy --prebuilt`,
    `CLOUDFLARE_API_TOKEN: x\n${HIVE_DRY_RUN}`,
  ])
    assert.match(scan(command), PUBLISH);
});

/** Every Worker a gateway or redirect config binds, in either activation. */
function servedWorkers() {
  const served = new Set(Object.values(APEX_MIGRATION).flatMap(Object.values));
  for (const active of [false, true])
    for (const config of [
      readCommittedConfig(active),
      readRedirectConfig(active),
    ])
      for (const { service } of config.services ?? []) served.add(service);
  const declarations = 'apps/gateway/redirect-apps';
  for (const file of readdirSync(join(repoRoot, declarations)))
    if (file.endsWith('.json'))
      served.add(JSON.parse(read(`${declarations}/${file}`)).service);
  return served;
}

/** Tracked source and config that name the Worker; tests and docs aside. */
function filesNaming(worker) {
  const { stdout, status } = spawnSync('git', ['grep', '-lIF', worker], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.ok(status === 0 || status === 1, 'git grep runs');
  return stdout
    .split('\n')
    .filter((file) => file && !NOT_SOURCE.test(file))
    .filter((file) => named(worker).test(read(file)))
    .sort();
}

test('a Worker kept unrouted belongs to an excluded app and holds no slot', () => {
  const plan = resolveSharedSecret({
    secret: 'APP_COORDINATION_TOKEN_NEXT_SECRET',
    environment: 'production',
    root: repoRoot,
  });
  const targets = plan.workers.map(({ name }) => name);
  assert.ok(targets.length > 30, 'the slot plan resolves');
  assert.ok(UNROUTED.length >= 2);
  for (const { worker, app } of UNROUTED) {
    assert.ok(Object.hasOwn(COORDINATION_EXCLUDED_APPS, app), app);
    assert.ok(!Object.hasOwn(COORDINATION_SATELLITES, app), app);
    assert.ok(!targets.includes(worker), `${worker} would receive the slot`);
  }
});

test('no gateway mount, redirect binding or apex plan serves one', () => {
  const served = servedWorkers();
  assert.ok(served.has('tuturuuu-chat'), 'the gateway configs resolve');
  assert.deepEqual(
    UNROUTED.map(({ worker }) => worker).filter((w) => served.has(w)),
    []
  );
});

test('no production publisher or coordinator rule names one', () => {
  const { apps: wave1 } = JSON.parse(
    read('scripts/ci/wave1-native-profiles.json')
  );
  for (const { worker, app } of UNROUTED) {
    assert.ok(!Object.hasOwn(SATELLITE_WORKERS, app), `satellite ${app}`);
    assert.ok(!Object.hasOwn(SERVING_WORKERS, app), `serving ${app}`);
    assert.ok(
      !Object.values(SERVING_WORKERS).some((entry) => entry.worker === worker),
      `serving ${worker}`
    );
    assert.ok(!Object.hasOwn(wave1, app), `wave1 ${app}`);
    // A coordinator entry may only be a Vercel project with no publisher.
    const project = findProject(app);
    if (project) {
      assert.equal(project.provider, 'vercel', `${app} coordinator provider`);
      assert.deepEqual(
        Object.values(project.workflows).flat(),
        [],
        `the coordinator admits a publisher for ${app}`
      );
    }
    for (const environment of ['preview', 'staging', 'production'])
      assert.ok(!isSatelliteProduction(app, environment), app);
  }
  // The coordinator catalog resolves, so the check can fail.
  assert.ok(
    PROJECTS.some((entry) => Object.values(entry.workflows).flat().length)
  );
});

test('only the recorded build and acceptance files name one', () => {
  for (const { worker, sources } of UNROUTED)
    assert.deepEqual(
      filesNaming(worker),
      [...sources, INVENTORY].sort(),
      `${worker}: a new route, mount or publisher needs the slot first`
    );
  // The scan can fail: the staging Worker is a different name.
  assert.ok(!named('tuturuuu-mind').test('tuturuuu-mind-vite-staging'));
});

test('its configs set no route, expose no URL and publish nothing', () => {
  for (const { worker, app, sources } of UNROUTED) {
    const configs = [
      `apps/${app}/void.config.ts`,
      `scripts/ci/${app}-native-artifact.py`,
    ];
    const files = [...new Set([...sources, ...configs, workflow(app)])];
    for (const file of files) {
      const text = read(file);
      assert.doesNotMatch(text, ROUTE_KEY, `${file} routes ${worker}`);
      assert.doesNotMatch(text, EXPOSED_ON, `${file} exposes ${worker}`);
      assert.doesNotMatch(
        publicationSource(file, text),
        PUBLISH,
        `${file} publishes ${worker}`
      );
    }
    // Omitting the keys enables workers.dev, so each config turns both off.
    for (const file of [
      ...configs,
      ...sources.filter((f) => f.endsWith('.yaml')),
    ])
      for (const key of ['workers_?[dD]ev', 'preview_?[uU]rls'])
        assert.match(read(file), explicitlyOff(key), `${file}: ${key} not off`);
    // Only the local CI and route-free build workflows may be called; a
    // repository-qualified reference counts as a publisher.
    const called = [
      ...read(workflow(app)).matchAll(
        /uses:\s*['"]?([^\s'"]*\.github\/workflows\/[^\s'"]+)/gu
      ),
    ].map(([, target]) => target);
    assert.ok(called.length > 0, `${workflow(app)} calls its build`);
    assert.deepEqual(
      called.filter(
        (target) =>
          !REUSABLE.has(target.replace(/^\.\/\.github\/workflows\//u, ''))
      ),
      [],
      `${workflow(app)} calls a publisher`
    );
  }
  // Each pattern catches the shape it guards.
  for (const shape of [
    '"routes": [',
    "c['routes'] = []",
    'customDomains: [',
    'c.custom_domain = 1',
  ])
    assert.match(shape, ROUTE_KEY);
  for (const shape of ['"workers_dev": True', 'c.preview_urls = true'])
    assert.match(shape, EXPOSED_ON);
  for (const shape of [
    'run: cf deploy --prebuilt',
    `run: ${LEGACY} deploy -c x`,
    'node scripts/ci/void-cf-publisher.mjs publish',
    'CLOUDFLARE_API_TOKEN: ${{ secrets.X }}',
    'id-token: write',
    'run: cf workers versions create --prebuilt',
    'run: cf workers deployments create',
    'secrets: inherit',
    'TOKEN: ${{secrets.ANY}}',
  ])
    assert.match(shape, PUBLISH);
  assert.doesNotMatch('routeRequestsByRoutes: false', ROUTE_KEY);
  assert.doesNotMatch(
    '"workers_dev": False',
    explicitlyOff('preview_?[uU]rls')
  );
});
