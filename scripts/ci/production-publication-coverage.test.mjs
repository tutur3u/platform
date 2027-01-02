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
import { findMainFollowTarget } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import { MAIN_FOLLOW_ADMITTED_APPS } from './main-follow-affected.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';
import { productionPublicationHold } from './production-publication-policy.ts';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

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

// Each new automatic route needs a reviewed publisher.
const AUTOMATIC_ROUTES = {
  apps: 'main-dispatch',
  calendar: 'main-dispatch',
  chat: 'main-dispatch',
  'docs-app': 'main-dispatch',
  drive: 'main-dispatch',
  external: 'main-dispatch',
  finance: 'main-dispatch',
  forms: 'main-dispatch',
  inventory: 'main-dispatch',
  mail: 'main-dispatch',
  marketing: 'main-dispatch',
  rewise: 'main-dispatch',
  sheets: 'main-dispatch',
  shortener: 'main-dispatch',
  slides: 'main-dispatch',
  admin: 'serving-workers',
  ai: 'serving-workers',
  contacts: 'serving-workers',
  git: 'serving-workers',
  learn: 'serving-workers',
  lms: 'serving-workers',
  nova: 'serving-workers',
  research: 'serving-workers',
  roadmap: 'serving-workers',
  teach: 'serving-workers',
  tools: 'serving-workers',
  track: 'serving-workers',
  wiki: 'serving-workers',
};

function fixtureRoot(t, { driver = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'publication-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(rootDir, '.github/workflows'), join(root, '.github/workflows'), {
    recursive: true,
  });
  const config = 'apps/deploy-coordinator/cloudflare.config.ts';
  const source = readFileSync(join(rootDir, config), 'utf8');
  const on = "DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('true'),";
  const off = "DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('false'),";
  const enabled = source.replace(off, on);
  const disabled = source.replace(on, off);
  assert.notEqual(enabled, disabled);
  mkdirSync(join(root, 'apps/deploy-coordinator'), { recursive: true });
  writeFileSync(join(root, config), driver ? enabled : disabled);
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

test('the enabled coordinator admits the reviewed automatic routes', (t) => {
  assertPinned(routesAt(fixtureRoot(t, { driver: true })), AUTOMATIC_ROUTES);
});

test('an exemption holds every automatic route, main-dispatch included', (t) => {
  const root = fixtureRoot(t, { driver: true });
  const unexempt = Object.fromEntries(
    productionPublicationCoverage(root, undefined, {}).map(({ app, route }) => [
      app,
      route,
    ])
  );
  // These satellites meet every main-dispatch condition, so an exemption is
  // all that holds one of them.
  for (const app of [
    'apps',
    'mail',
    'tasks',
    'mastermind',
    'drive',
    'finance',
    'chat',
  ])
    assert.equal(unexempt[app], 'main-dispatch', app);
  const routes = routesAt(root);
  for (const app of Object.keys(productionPublicationExemptions))
    assert.equal(routes[app], null, app);
});

test('the serving Workers publish automatically; the planner apps wait on exemptions', () => {
  const routes = routesAt(rootDir);
  for (const app of [
    'tasks',
    'mastermind',
    'pay',
    'deploy-coordinator',
    'meet',
    'coordination',
    'cron-control',
    'devbox-control',
    'workspace',
  ]) {
    assert.equal(routes[app], null, app);
    assert.ok(productionPublicationExemptions[app], app);
  }
  // Meet's exemption holds only automatic routes; its operator release
  // dispatch reads the policy alone.
  assert.equal(productionPublicationHold('meet-cloudflare.yaml'), undefined);
  assert.ok(
    productionPublicationHold('meet-cloudflare.yaml', { automatic: true })
  );
  assert.equal(meetAiContainment.CONTAINMENT_IN_FORCE, false);
  assert.match(
    productionPublicationPolicy.meet.reason,
    /transcription released to paid and staff hosts/
  );
  for (const app of ['roadmap', 'teach', 'tools', 'lms'])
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

const unexemptTasks = (root) =>
  productionPublicationCoverage(root, ['tasks'], {})[0];

test('a main-follow release workflow without a release input loses the main-dispatch route', (t) => {
  const root = fixtureRoot(t, { driver: true });
  assert.equal(unexemptTasks(root).route, 'main-dispatch');
  const file = join(root, '.github/workflows/tasks-cloudflare.yaml');
  const workflow = readFileSync(file, 'utf8');
  const stripped = workflow.replaceAll(/^      release:$/gm, '      released:');
  assert.notEqual(stripped, workflow);
  writeFileSync(file, stripped);
  const tasks = unexemptTasks(root);
  assert.equal(tasks.route, null);
  assert.ok(
    tasks.gaps.includes('tasks-cloudflare.yaml has no release dispatch input'),
    tasks.gaps.join('; ')
  );
});

test('a planner target without main-dispatch is no route', () => {
  const [meet] = productionPublicationCoverage(rootDir, ['meet'], {});
  assert.equal(meet.route, null);
  assert.ok(
    meet.gaps.includes(
      'the planner runs only on production, which no production environment admits'
    ),
    meet.gaps.join('; ')
  );
  assert.ok(
    meet.gaps.includes(
      'the main-follow driver does not release it on its own workflow'
    ),
    meet.gaps.join('; ')
  );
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
  const [mail] = productionPublicationCoverage(root, ['mail'], {});
  assert.equal(mail.route, null);
  assert.ok(
    mail.gaps.includes(
      'wave1-native-production.yaml does not admit a release-tag dispatch'
    ),
    mail.gaps.join('; ')
  );
});

const RELEASE_REF =
  "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/release/'))";

test('a negated or misparsed release-tag condition does not admit the tag', (t) => {
  const root = fixtureRoot(t, { driver: true });
  const file = join(root, '.github/workflows/tasks-cloudflare.yaml');
  const workflow = readFileSync(file, 'utf8');
  const negated = workflow.replaceAll(
    "startsWith(github.ref, 'refs/tags/release/')",
    "!startsWith(github.ref, 'refs/tags/release/')"
  );
  assert.notEqual(negated, workflow);
  assert.equal(unexemptTasks(root).route, 'main-dispatch');
  writeFileSync(file, negated);
  assert.equal(unexemptTasks(root).route, null);
  for (const wrap of [
    (clause) => `! ${clause}`,
    (clause) => `!(${clause})`,
    (clause) => `${clause} == false`,
    (clause) => `((${clause}) == false)`,
    (clause) => `(${clause}) != true`,
    (clause) => `false == ${clause}`,
  ]) {
    writeFileSync(file, workflow.replaceAll(RELEASE_REF, wrap(RELEASE_REF)));
    assert.equal(unexemptTasks(root).route, null, wrap('clause'));
  }
  // A job id outside [a-z0-9-] still starts its own job.
  writeFileSync(
    file,
    `${workflow.trimEnd()}\n  deploy_Prod: # added\n    if: \${{ github.ref == 'refs/heads/main' }}\n    environment: tasks-production\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n`
  );
  assert.equal(unexemptTasks(root).route, null);
});

test('removing the planner changes no route or problem, driver on or off', (t) => {
  for (const driver of [false, true]) {
    const root = fixtureRoot(t, { driver });
    const before = productionPublicationCoverage(root, undefined, {});
    const expectedProblems = driver
      ? []
      : Object.keys(AUTOMATIC_ROUTES)
          .filter((app) => AUTOMATIC_ROUTES[app] === 'main-dispatch')
          .map(
            (app) =>
              `${app}: excluded from production publication without an exemption (the main-follow driver is disabled; ${
                ['apps', 'calendar', 'external', 'mail'].includes(app)
                  ? 'the planner runs only on production, which no production environment admits'
                  : 'no automatic production publisher exists'
              })`
          );
    const problems = () =>
      productionPublicationCoverageProblems({ rootDir: root });
    assert.deepEqual(problems(), expectedProblems);
    rmSync(join(root, '.github/workflows/vercel-production.yaml'));
    assert.deepEqual(
      productionPublicationCoverage(root, undefined, {}),
      before
    );
    assert.deepEqual(problems(), expectedProblems);
  }
});

test('only the main-follow driver and the serving Workers give an app a route', (t) => {
  // Holds without reading the planner: with the driver on and no records,
  // an app the driver does not release and no serving leg publishes has no
  // route, so a third route has to change this test.
  const coverage = productionPublicationCoverage(
    fixtureRoot(t, { driver: true }),
    undefined,
    {}
  );
  const unreleased = coverage.filter(
    ({ app }) =>
      !Object.hasOwn(CATALOG_BY_APP, app) &&
      !Object.hasOwn(SERVING_WORKERS, app)
  );
  assert.ok(unreleased.some((entry) => entry.app === 'meet'));
  for (const { app, route } of unreleased) assert.equal(route, null, app);
});

test('a catalog app the main-follow driver never enqueues has no route', (t) => {
  // Control Workers are wired into the main-follow enqueue list: unexempted
  // they route via main-dispatch, and under live exemptions they stay held.
  const driverRoot = fixtureRoot(t, { driver: true });
  const controlApps = ['coordination', 'cron-control', 'devbox-control'];
  const unexempt = productionPublicationCoverage(driverRoot, controlApps, {});
  for (const { app, route, gaps } of unexempt) {
    assert.ok(Object.hasOwn(CATALOG_BY_APP, app), app);
    assert.equal(route, 'main-dispatch', `${app}: ${gaps.join('; ')}`);
    assert.deepEqual(gaps, [], app);
  }
  const withLiveExemptions = productionPublicationCoverage(
    driverRoot,
    controlApps
  );
  for (const { app, route } of withLiveExemptions) {
    assert.equal(route, null, app);
  }
  // Dropping an app from the enqueue list removes its main-dispatch route.
  const unwired = productionPublicationCoverage(
    driverRoot,
    ['coordination'],
    {},
    {
      admittedApps: MAIN_FOLLOW_ADMITTED_APPS.filter(
        (app) => app !== 'coordination'
      ),
    }
  );
  assert.equal(unwired[0]?.route, null);
  assert.ok(
    unwired[0]?.gaps.includes('the main-follow driver never enqueues it'),
    `coordination: ${unwired[0]?.gaps.join('; ')}`
  );
});

test('the main-follow driver holds every exempt app it could otherwise route', (t) => {
  // The release workflows read the source policy alone, so the driver itself
  // refuses exempt apps: plan, enqueue and the dispatch-time re-read all call
  // checkAutomaticPublicationHold, which reads the exemptions.
  const unexempt = productionPublicationCoverage(
    fixtureRoot(t, { driver: true }),
    undefined,
    {}
  );
  const exposed = unexempt
    .filter(
      ({ app, route }) =>
        route === 'main-dispatch' &&
        Object.hasOwn(productionPublicationExemptions, app)
    )
    .map(({ app }) => app);
  // Once no exempt app could route through main-dispatch this is moot; it
  // fails so that change also revisits the test.
  assert.ok(exposed.length > 0);
  for (const app of exposed) {
    const sharedWorkflow = CATALOG_BY_APP[app].workflow;
    // The exemption holds the app on its own, with the carve-out lifted.
    const exempt = checkAutomaticPublicationHold(app, {
      sharedWorkflow,
      carveOutActive: false,
    });
    assert.equal(exempt.held, true, `${app}: the exemption must hold it`);
    assert.doesNotMatch(exempt.reason, /GH-446/u, app);
    assert.equal(
      checkAutomaticPublicationHold(app, { sharedWorkflow }).held,
      true,
      app
    );
  }
  // Every exempt catalog app, routed or not, stays held without the carve-out.
  for (const app of Object.keys(productionPublicationExemptions)) {
    if (!Object.hasOwn(CATALOG_BY_APP, app)) continue;
    const held = checkAutomaticPublicationHold(app, {
      sharedWorkflow: CATALOG_BY_APP[app].workflow,
      carveOutActive: false,
    });
    assert.equal(held.held, true, `${app}: exempt but released`);
  }
});

test('the deploy coordinator is held from main-follow because it publishes itself', (t) => {
  // Self-publication names the deployment and version it replaces, which no
  // automatic dispatch can supply, so it carries a permanent exemption.
  const target = findMainFollowTarget('deploy-coordinator');
  assert.equal(target?.autoDispatch, false);
  assert.match(
    target.holdReason,
    /previous_deployment_id and previous_version_id/
  );
  assert.equal(Object.hasOwn(CATALOG_BY_APP, 'deploy-coordinator'), false);
  const workflow = readFileSync(
    join(rootDir, '.github/workflows/deploy-coordinator-cloudflare.yaml'),
    'utf8'
  );
  for (const name of ['previous_deployment_id', 'previous_version_id'])
    assert.match(workflow, new RegExp(`^      ${name}:$`, 'm'), name);
  assert.ok(productionPublicationExemptions['deploy-coordinator']);
  const [coverage] = productionPublicationCoverage(
    fixtureRoot(t, { driver: true }),
    ['deploy-coordinator'],
    {}
  );
  assert.equal(coverage.route, null);
});
