import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MAIN_FOLLOW_TARGETS } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import { PROJECTS } from '../../apps/deploy-coordinator/src/projects.ts';
import { ENROLLED } from '../ci/main-follow-hourly.mjs';
import { checkAutomaticPublicationHold } from '../ci/main-follow-policy-hold.mjs';
import {
  buildInventory,
  INVENTORY_PATH,
  readWorkflows,
  serialize,
} from './inventory.mjs';

const workflows = readWorkflows();

test('the Admin view shows the inventory the repository has now', () => {
  assert.equal(
    readFileSync(INVENTORY_PATH, 'utf8'),
    serialize(buildInventory()),
    'Run node scripts/release-schedules/inventory.mjs --write'
  );
});

test('private macOS Canary shows the GitHub admission schedule', () => {
  const canary = buildInventory().rows.find(
    ({ id }) => id === 'desktop-canary-macos'
  );
  assert.equal(canary.start, 'timer');
  assert.equal(canary.timer, 'desktop-nightly-release.yaml');
  assert.equal(canary.cron, '13,43 * * * *');
});

test('a new timer without a row fails', () => {
  const next = new Map(workflows).set(
    'new-app-release.yaml',
    "on:\n  schedule:\n    - cron: '0 3 * * *'\n"
  );
  assert.throws(
    () => buildInventory({ workflows: next }),
    /new-app-release\.yaml has a timer: give it a row/u
  );
});

test('a timer written in a way the reader does not know fails', () => {
  const next = new Map(workflows).set(
    'new-app-release.yaml',
    'on:\n  schedule:\n    - cron: 0 3 * * *\n'
  );
  assert.throws(
    () => buildInventory({ workflows: next }),
    /a timer could not be read/u
  );
});

test('a second timer in a release workflow fails', () => {
  const file = 'npm-hourly.yaml';
  const next = new Map(workflows).set(
    file,
    `${workflows.get(file)}\n    - cron: '45 * * * *'\n`
  );
  assert.throws(() => buildInventory({ workflows: next }), /several timers/u);
});

test('switching a channel on in its workflow fails until the row says so', () => {
  const file = 'easy-parent-app-build.yaml';
  const next = new Map(workflows).set(
    file,
    workflows.get(file).replaceAll('if: ${{ false }}', 'if: ${{ true }}')
  );
  assert.throws(() => buildInventory({ workflows: next }), /switch changed/u);
});

test('a new way to release the stable desktop app fails until it is named', () => {
  const next = new Map(workflows).set(
    'desktop-stable-next.yaml',
    'on:\n  workflow_dispatch:\n'
  );
  assert.throws(
    () => buildInventory({ workflows: next }),
    /desktop-stable-next\.yaml can release the stable desktop app/u
  );
});

test('a further release workflow with other run names fails', () => {
  const file = 'desktop-stable-publish.yaml';
  const next = new Map(workflows).set(
    file,
    workflows
      .get(file)
      .replace('run-name: stable-publication', 'run-name: publish')
  );
  assert.throws(
    () => buildInventory({ workflows: next }),
    /names its runs differently/u
  );
});

test('a renamed release, clock or hold step fails', () => {
  for (const [file, step] of [
    ['desktop-nightly-release.yaml', 'Reserve Canary clock slot'],
    ['mobile-deploy-stores.yaml', 'Deliver to Google Play internal'],
    ['easy-parent-app-build.yaml', 'Record the delivered revision'],
    ['easy-parent-app-build.yaml', 'On hold until'],
  ]) {
    const next = new Map(workflows).set(
      file,
      workflows.get(file).replaceAll(step, 'Something else')
    );
    assert.throws(
      () => buildInventory({ workflows: next }),
      /no step is called|does not name the hold/u
    );
  }
});

test('a Worker outside the registry is by hand only if its workflow deploys', () => {
  const { rows } = buildInventory();
  const start = (id) => rows.find((row) => row.id === `web-${id}`).start;
  assert.equal(start('sso-signer'), 'hand');
  assert.equal(start('workspace-secrets'), 'hand');
  // Its deploy command is a dry run.
  assert.equal(start('api'), 'unlisted');
});

test('a new web app in the registry or catalog gets its own row', () => {
  const [target] = MAIN_FOLLOW_TARGETS;
  const [project] = PROJECTS;
  const { rows } = buildInventory({
    targets: [
      ...MAIN_FOLLOW_TARGETS,
      { ...target, app: 'brand-new', coordinatorProject: 'brand-new' },
    ],
    projects: [...PROJECTS, { ...project, id: 'brand-new-worker' }],
    enrolled: ['brand-new'],
    holdOf: () => ({ held: false }),
  });
  assert.equal(rows.find((r) => r.id === 'web-brand-new').start, 'timer');
  assert.equal(rows.find((r) => r.id === 'web-brand-new-worker').start, 'hand');
});

test('only an app the web timer may release is planned by it', () => {
  const { rows } = buildInventory();
  const notes = ['not_on_timer', 'holds_database_access'];
  const web = rows.filter((row) => row.follow || notes.includes(row.note));
  assert.equal(web.length, MAIN_FOLLOW_TARGETS.length);
  for (const { app, workflow, autoDispatch } of MAIN_FOLLOW_TARGETS) {
    const row = rows.find(({ id }) => id === `web-${app}`);
    const timed = autoDispatch && ENROLLED.includes(app);
    assert.equal(row.start, timed ? 'timer' : 'hand', app);
    assert.equal(row.cron === null, !timed, app);
    const { held } = checkAutomaticPublicationHold(app, {
      sharedWorkflow: workflow,
    });
    if (timed) assert.equal(row.note, held ? 'policy_held' : null, app);
  }
});

test('merged apps have no row and by-hand apps name their reason', () => {
  const { rows } = buildInventory();
  const find = (id) => rows.find((row) => row.id === `web-${id}`);
  for (const id of ['mind', 'hive', 'platform', 'parley', 'lettin'])
    assert.equal(find(id), undefined);
  for (const id of ['cron-control', 'devbox-control']) {
    assert.equal(find(id).start, 'hand');
    assert.equal(find(id).note, 'holds_database_access');
  }
  assert.throws(
    () => buildInventory({ enrolled: ['cron-control'] }),
    /by hand on purpose/u
  );
});

test('another repository is named without its workflow', () => {
  const external = PROJECTS.filter((project) => project.externalRepository);
  assert.ok(external.length > 0);
  const { rows } = buildInventory();
  for (const { id, externalRepository } of external) {
    const row = rows.find((entry) => entry.id === `web-${id}`);
    assert.equal(row.lane, null);
    assert.equal(row.evidence, null);
    assert.equal(row.start, 'elsewhere');
    assert.ok(!JSON.stringify(row).includes(externalRepository.name));
  }
});
