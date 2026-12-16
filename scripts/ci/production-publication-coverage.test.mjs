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
  mainFollowEnabled,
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

// Every route change is a reviewed edit of this table. The main-follow
// driver is disabled in the checked-in coordinator configuration, and the
// planner cannot publish the apps it would release, so those carry
// exemptions until it is enabled.
const AUTOMATIC_ROUTES = {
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
  'devbox-control': 'planner',
  meet: 'planner',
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

test('enabling the driver alone changes no route while its apps are exempt', (t) => {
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
  // Drive and the hosted satellites meet every main-dispatch condition; only
  // their exemptions hold them.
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

test('Meet and the serving Workers publish automatically; the main-follow apps wait', () => {
  const routes = routesAt(rootDir);
  assert.equal(routes.meet, 'planner');
  for (const app of [
    'apps',
    'mail',
    'calendar',
    'tasks',
    'mastermind',
    'deploy-coordinator',
  ]) {
    assert.equal(routes[app], null, app);
    assert.ok(productionPublicationExemptions[app], app);
  }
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

test('a reachability gate that refuses the production ref is no planner route', (t) => {
  const [tasks] = productionPublicationCoverage(rootDir, ['tasks'], {});
  assert.equal(tasks.route, null);
  assert.ok(
    tasks.gaps.includes(
      "tasks-cloudflare.yaml refuses the planner's production ref before publishing"
    ),
    tasks.gaps.join('; ')
  );
  const root = fixtureRoot(t);
  const file = join(root, '.github/workflows/tasks-cloudflare.yaml');
  const workflow = readFileSync(file, 'utf8');
  const admitting = workflow.replace(
    "          if (ref === 'refs/heads/main') {",
    "          if (ref === 'refs/heads/main' || ref === 'refs/heads/production') {"
  );
  assert.notEqual(admitting, workflow);
  writeFileSync(file, admitting);
  assert.equal(unexemptTasks(root).route, 'planner');
});

test('a planner call through the wave-1 publisher is no route', (t) => {
  const [mail] = productionPublicationCoverage(rootDir, ['mail'], {});
  assert.equal(mail.route, null);
  assert.ok(
    mail.gaps.includes(
      'the planner calls wave1-native-production.yaml, and a called run never publishes'
    ),
    mail.gaps.join('; ')
  );
  // A publisher whose called runs accept the release input would publish
  // them, so the planner route would count again.
  const root = fixtureRoot(t);
  const file = join(root, '.github/workflows/wave1-native-production.yaml');
  const workflow = readFileSync(file, 'utf8');
  const opened = workflow.replace(
    '  workflow_call:\n    inputs:\n',
    '  workflow_call:\n    inputs:\n      release:\n        type: boolean\n'
  );
  assert.notEqual(opened, workflow);
  writeFileSync(file, opened);
  const [reopened] = productionPublicationCoverage(root, ['mail'], {});
  assert.equal(reopened.route, 'planner');
});

test('an unreadable publisher condition counts as never publishing', (t) => {
  const root = fixtureRoot(t);
  const file = join(root, '.github/workflows/wave1-native-production.yaml');
  const workflow = readFileSync(file, 'utf8');
  const folded = workflow.replace(
    /^ {4}if: (\$\{\{.*)$/gm,
    '    if: >-\n      $1'
  );
  assert.notEqual(folded, workflow);
  // Without the release requirement a readable condition would publish.
  const opened = workflow.replaceAll(' && inputs.release == true', '');
  assert.notEqual(opened, workflow);
  writeFileSync(file, opened);
  assert.equal(
    productionPublicationCoverage(root, ['mail'], {})[0].route,
    'planner'
  );
  writeFileSync(file, folded.replaceAll(' && inputs.release == true', ''));
  assert.equal(
    productionPublicationCoverage(root, ['mail'], {})[0].route,
    null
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

test('removing the planner uncovers exactly the planner apps, driver on or off', (t) => {
  const planned = plannerApps(AUTOMATIC_ROUTES);
  assert.ok(planned.includes('meet'));
  for (const driver of [false, true]) {
    const root = fixtureRoot(t, { driver });
    assert.deepEqual(uncoveredWithoutPlanner(root), planned, String(driver));
    for (const [app, route] of Object.entries(routesAt(root)))
      if (route) assert.equal(route, AUTOMATIC_ROUTES[app], app);
  }
});

test('the main-follow driver stays disabled while it would publish an exempt app', (t) => {
  // The driver dispatches release workflows that read the source policy
  // alone, so enabling it would publish any exempt app that otherwise meets
  // every main-dispatch condition.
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
  // Once no exempt app could route through main-dispatch the kill switch is
  // moot; this fails so that change also revisits the test.
  assert.ok(exposed.length > 0);
  assert.equal(
    mainFollowEnabled(rootDir),
    false,
    `the driver would publish exempt apps: ${exposed.join(', ')}`
  );
});
