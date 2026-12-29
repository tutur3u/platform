import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MAIN_FOLLOW_TARGETS } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import { PROJECTS } from '../../apps/deploy-coordinator/src/projects.ts';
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

test('a new web app in the registry or catalog gets its own row', () => {
  const [target] = MAIN_FOLLOW_TARGETS;
  const [project] = PROJECTS;
  const { rows } = buildInventory({
    targets: [
      ...MAIN_FOLLOW_TARGETS,
      { ...target, app: 'brand-new', coordinatorProject: 'brand-new' },
    ],
    projects: [...PROJECTS, { ...project, id: 'brand-new-worker' }],
  });
  assert.equal(rows.find((r) => r.id === 'web-brand-new').start, 'timer');
  assert.equal(rows.find((r) => r.id === 'web-brand-new-worker').start, 'hand');
});

test('another repository is named without its workflow', () => {
  const external = PROJECTS.filter((project) => project.externalRepository);
  assert.ok(external.length > 0);
  const { rows } = buildInventory();
  for (const { id, externalRepository } of external) {
    const row = rows.find((entry) => entry.id === `web-${id}`);
    assert.equal(row.lane, null);
    assert.equal(row.evidence, null);
    assert.equal(row.start, 'unknown');
    assert.ok(!JSON.stringify(row).includes(externalRepository.name));
  }
});
