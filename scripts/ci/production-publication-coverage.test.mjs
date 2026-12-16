// Every active production app reports an automatic production route, or
// tuturuuu.ci.ts records a dated, owner-approved exemption for it.
import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  productionPublicationExemptions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import meetAiContainment from '../check-meet-ai-containment.js';
import {
  activeProductionApps,
  isNamedOwner,
  productionPublicationCoverage,
  productionPublicationCoverageProblems,
} from './production-publication-coverage.ts';
import { productionPublicationHold } from './production-publication-policy.ts';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '../..');

test('every active production app publishes automatically or has a current exemption', () => {
  assert.deepEqual(productionPublicationCoverageProblems({ rootDir }), []);
});

function routesAt(root, apps) {
  return Object.fromEntries(
    productionPublicationCoverage(root, apps).map(({ app, route }) => [
      app,
      route,
    ])
  );
}

// Every route change is a reviewed edit of these tables. The main-follow
// driver is disabled in the checked-in coordinator configuration, so
// main-dispatch apps report the planner until it is enabled.
const DRIVER_APPS = ['apps', 'mail', 'tasks', 'mastermind'];
const AUTOMATIC_ROUTES = {
  apps: 'planner',
  mail: 'planner',
  tasks: 'planner',
  mastermind: 'planner',
  admin: 'serving-workers',
  ai: 'serving-workers',
  contacts: 'serving-workers',
  learn: 'serving-workers',
  lms: 'serving-workers',
  nova: 'serving-workers',
  roadmap: 'serving-workers',
  teach: 'serving-workers',
  tools: 'serving-workers',
  coordination: 'planner',
  'cron-control': 'planner',
  'deploy-coordinator': 'planner',
  'devbox-control': 'planner',
  meet: 'planner',
};
const DRIVER_ROUTES = {
  ...AUTOMATIC_ROUTES,
  ...Object.fromEntries(DRIVER_APPS.map((app) => [app, 'main-dispatch'])),
};

function fixtureRoot(t, { driver = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'publication-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(rootDir, '.github/workflows'), join(root, '.github/workflows'), {
    recursive: true,
  });
  cpSync(
    join(rootDir, 'scripts/ci/wave1-native-profiles.json'),
    join(root, 'scripts/ci/wave1-native-profiles.json')
  );
  const config = 'apps/deploy-coordinator/cloudflare.config.ts';
  const source = readFileSync(join(rootDir, config), 'utf8');
  const enabled = source.replace(
    "DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('false'),",
    "DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('true'),"
  );
  assert.notEqual(enabled, source);
  mkdirSync(join(root, 'apps/deploy-coordinator'), { recursive: true });
  writeFileSync(join(root, config), driver ? enabled : source);
  return root;
}

function assertPinned(routes, pinned) {
  for (const [app, route] of Object.entries(routes)) {
    if (route) assert.equal(route, pinned[app], app);
    else assert.ok(Object.hasOwn(productionPublicationExemptions, app), app);
  }
  for (const app of Object.keys(pinned))
    assert.equal(routes[app], pinned[app], app);
}

test('each app reports its pinned route or an exemption', () => {
  assertPinned(routesAt(rootDir), AUTOMATIC_ROUTES);
});

test('the enabled main-follow driver takes precedence over the planner', (t) => {
  assertPinned(routesAt(fixtureRoot(t, { driver: true })), DRIVER_ROUTES);
});

test('an exemption holds every automatic route, main-dispatch included', (t) => {
  const root = fixtureRoot(t, { driver: true });
  const unexempt = Object.fromEntries(
    productionPublicationCoverage(root, undefined, {}).map(({ app, route }) => [
      app,
      route,
    ])
  );
  // Drive and the hosted satellites meet every main-dispatch condition; only
  // their exemptions hold them.
  for (const app of ['drive', 'finance', 'chat'])
    assert.equal(unexempt[app], 'main-dispatch', app);
  const routes = routesAt(root);
  for (const app of Object.keys(productionPublicationExemptions))
    assert.equal(routes[app], null, app);
});

test('Mail, Apps, Meet and the serving Workers publish automatically; Calendar waits', () => {
  const routes = routesAt(rootDir);
  for (const app of ['mail', 'apps', 'tasks', 'mastermind', 'meet'])
    assert.equal(routes[app], 'planner', app);
  assert.equal(routes.calendar, null);
  assert.ok(productionPublicationExemptions.calendar);
  assert.equal(productionPublicationExemptions.meet, undefined);
  assert.equal(productionPublicationHold('meet-cloudflare.yaml'), undefined);
  assert.equal(meetAiContainment.CONTAINMENT_IN_FORCE, true);
  assert.match(
    productionPublicationPolicy.meet.reason,
    /transcription contained by MEET_AI_DISABLED/
  );
  for (const app of ['roadmap', 'learn', 'teach', 'nova', 'tools', 'lms'])
    assert.equal(routes[app], 'serving-workers', app);
});

test('active apps cover every exclusion, policy record and planner target', () => {
  const apps = activeProductionApps();
  for (const app of ['lettin', 'parley', 'colab', 'track', 'mind', 'drive'])
    assert.ok(apps.includes(app), app);
});

const exemption = {
  reason: 'fixture',
  owner: 'vhpx',
  approvedOn: '2026-11-25',
  source: 'none',
};

function problems(exemptions) {
  return productionPublicationCoverageProblems({
    rootDir,
    exemptions: { ...productionPublicationExemptions, ...exemptions },
  });
}

test('a held app without an exemption fails', () => {
  const { lettin: _removed, ...rest } = productionPublicationExemptions;
  assert.match(
    productionPublicationCoverageProblems({ rootDir, exemptions: rest }).join(
      '\n'
    ),
    /lettin: excluded from production publication without an exemption/
  );
});

for (const [name, record, message] of [
  [
    'an unassigned owner',
    { ...exemption, owner: 'UNASSIGNED' },
    /GitHub login or @org\/team/,
  ],
  ['a blank owner', { ...exemption, owner: ' ' }, /owner must be/],
  [
    'a lane label as owner',
    { ...exemption, owner: 'prod-owner' },
    /GitHub login or @org\/team/,
  ],
  [
    'an owner that is not a login',
    { ...exemption, owner: 'Release team' },
    /GitHub login or @org\/team/,
  ],
  [
    'a login with a trailing hyphen',
    { ...exemption, owner: 'vhpx-' },
    /GitHub login or @org\/team/,
  ],
  [
    'a missing date',
    { reason: 'x', owner: 'x', source: 'none' },
    /exactly reason, owner, approvedOn and source/,
  ],
  [
    'an impossible date',
    { ...exemption, approvedOn: '2026-02-30' },
    /YYYY-MM-DD/,
  ],
  ['a malformed date', { ...exemption, approvedOn: '25 Nov' }, /YYYY-MM-DD/],
  [
    'a leftover expiry',
    { ...exemption, expires: '2026-12-09' },
    /exactly reason, owner, approvedOn and source/,
  ],
  [
    'a malformed source',
    { ...exemption, source: 'see thread' },
    /commit SHA or none/,
  ],
]) {
  test(`an exemption with ${name} fails`, () => {
    assert.match(problems({ git: record }).join('\n'), message);
  });
}

test('the check does not depend on the current date', (t) => {
  // Fake timers cover both Date.now() and new Date().
  t.mock.timers.enable({ apis: ['Date'] });
  for (const year of [2000, 2026, 2030, 2099]) {
    t.mock.timers.setTime(Date.UTC(year, 0, 1));
    assert.equal(new Date().getUTCFullYear(), year);
    assert.equal(new Date(Date.now()).getUTCFullYear(), year);
    assert.deepEqual(productionPublicationCoverageProblems({ rootDir }), []);
    assert.match(
      problems({ git: { ...exemption, approvedOn: '2026-11-25' } }).join('\n'),
      /^$/
    );
  }
});

test('named owners accept GitHub logins and team handles', () => {
  for (const owner of ['vhpx', 'a-b', '@tutur3u/platform-release'])
    assert.ok(isNamedOwner(owner), owner);
  for (const owner of ['', '-x', 'a--b', 'prod-owner', 'release-lane', 'TBD'])
    assert.ok(!isNamedOwner(owner), owner);
});

test('an exemption holds an app from automatic publication', () => {
  const routes = Object.fromEntries(
    productionPublicationCoverage(rootDir, ['mail'], { mail: exemption }).map(
      ({ app, route }) => [app, route]
    )
  );
  assert.equal(routes.mail, null);
  assert.deepEqual(problems({ mail: exemption }), []);
});

test('an exemption for an unknown app fails', () => {
  assert.match(
    problems({ unknown: exemption }).join('\n'),
    /unknown production app/
  );
});

test('a main-follow release workflow without a release input falls back to the planner', (t) => {
  const root = fixtureRoot(t, { driver: true });
  const file = join(root, '.github/workflows/tasks-cloudflare.yaml');
  const workflow = readFileSync(file, 'utf8');
  const stripped = workflow.replaceAll(/^      release:$/gm, '      released:');
  assert.notEqual(stripped, workflow);
  writeFileSync(file, stripped);
  const [tasks] = productionPublicationCoverage(root, ['tasks']);
  assert.equal(tasks.route, 'planner');
});

test('a publish job that refuses release tags loses the main-dispatch route', (t) => {
  const root = fixtureRoot(t, { driver: true });
  const file = join(root, '.github/workflows/wave1-native-production.yaml');
  const workflow = readFileSync(file, 'utf8');
  const [head, publish] = workflow.split('\n  publish:\n');
  const stripped = `${head}\n  publish:\n${publish.replace(
    "startsWith(github.ref, 'refs/tags/release/')",
    "startsWith(github.ref, 'refs/tags/other/')"
  )}`;
  assert.notEqual(stripped, workflow);
  assert.ok(head.includes("startsWith(github.ref, 'refs/tags/release/')"));
  writeFileSync(file, stripped);
  const [mail] = productionPublicationCoverage(root, ['mail']);
  assert.equal(mail.route, 'planner');
});

function uncoveredWithoutPlanner(root) {
  rmSync(join(root, '.github/workflows/vercel-production.yaml'));
  return productionPublicationCoverageProblems({ rootDir: root })
    .map((problem) => problem.split(':')[0])
    .sort();
}

const plannerApps = (routes) =>
  Object.entries(routes)
    .filter(([, route]) => route === 'planner')
    .map(([app]) => app)
    .sort();

test('removing the planner while the driver is off uncovers every planner app', (t) => {
  assert.deepEqual(
    uncoveredWithoutPlanner(fixtureRoot(t)),
    plannerApps(AUTOMATIC_ROUTES)
  );
});

test('removing the planner with the driver on uncovers only the planner-only apps', (t) => {
  const root = fixtureRoot(t, { driver: true });
  assert.deepEqual(uncoveredWithoutPlanner(root), plannerApps(DRIVER_ROUTES));
  for (const [app, route] of Object.entries(routesAt(root)))
    if (route) assert.equal(route, DRIVER_ROUTES[app], app);
});
