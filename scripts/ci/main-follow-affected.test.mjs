import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAIN_FOLLOW_TARGETS } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import {
  productionAppExclusions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import {
  APP_WORKFLOWS,
  computeAffectedMainFollowApps,
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

test('MAIN_FOLLOW_ADMITTED_APPS aligns with tuturuuu.ci.ts policy and main-follow-targets.ts', () => {
  assert.ok(MAIN_FOLLOW_ADMITTED_APPS.length > 0);
  for (const excluded of [
    ...Object.keys(productionAppExclusions),
    'meet',
    'whiteboards',
    'research',
    'web',
    'deploy-coordinator',
  ]) {
    assert.equal(
      MAIN_FOLLOW_ADMITTED_APPS.includes(excluded),
      false,
      `${excluded} must not be auto-dispatched`
    );
  }
  for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
    if (Object.hasOwn(productionPublicationPolicy, app)) {
      assert.equal(productionPublicationPolicy[app].state, 'admitted', app);
    }
  }
  for (const app of ['ai', 'external', 'git', 'wiki']) {
    assert.ok(MAIN_FOLLOW_ADMITTED_APPS.includes(app), app);
  }
  const targetsSrc = readFileSync(
    path.join(REPO_ROOT, 'apps/deploy-coordinator/src/main-follow-targets.ts'),
    'utf8'
  );
  for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
    assert.ok(targetsSrc.includes(`'${app}'`), app);
  }
});

test('manual serving targets use matching production projects and inputs', () => {
  for (const app of ['admin', 'contacts', 'track']) {
    const target = MAIN_FOLLOW_TARGETS.find((entry) => entry.app === app);
    assert.ok(target?.autoDispatch);
    assert.equal(target.coordinatorProject, app);
    assert.equal(target.workflow, 'serving-workers-production.yaml');
    assert.equal(APP_WORKFLOWS[app], target.workflow);
    assert.ok(MAIN_FOLLOW_ADMITTED_APPS.includes(app));
    assert.deepEqual(
      target.buildInputs('d'.repeat(40)),
      CATALOG_BY_APP[app].inputs('d'.repeat(40))
    );
  }
});

test('Converse + L4: every auto-dispatched target is admitted or source-policy held, APP_WORKFLOWS matches CATALOG_BY_APP, and missing sharedWorkflow fails closed', () => {
  const autoDispatched = MAIN_FOLLOW_TARGETS.filter(
    (target) => target.autoDispatch
  ).map((target) => target.app);
  assert.ok(autoDispatched.includes('coordination'));
  for (const app of autoDispatched) {
    const admitted = MAIN_FOLLOW_ADMITTED_APPS.includes(app);
    const sourceHeld =
      Object.hasOwn(productionAppExclusions, app) ||
      (Object.hasOwn(productionPublicationPolicy, app) &&
        productionPublicationPolicy[app].state !== 'admitted');
    assert.ok(
      admitted || sourceHeld,
      `${app} is auto-dispatched but never enqueued`
    );
  }
  for (const app of ['coordination', 'cron-control', 'devbox-control']) {
    assert.ok(MAIN_FOLLOW_ADMITTED_APPS.includes(app), app);
  }
  // Isolated change on cron-control selects only cron-control when unexempted,
  // and [] under live tuturuuu.ci.ts untilMainFollowReleases exemption.
  const unexemptCron = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/cron-control/src/control.ts'],
    checkHold: () => ({ held: false, reason: null }),
  });
  assert.deepEqual(unexemptCron.apps, ['cron-control']);
  const liveCron = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/cron-control/src/control.ts'],
    log: () => {},
  });
  assert.deepEqual(liveCron.apps, []);

  // L4 part 1: APP_WORKFLOWS equals CATALOG_BY_APP[app].workflow for every admitted app
  for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
    assert.equal(
      APP_WORKFLOWS[app],
      CATALOG_BY_APP[app]?.workflow,
      `APP_WORKFLOWS[${app}] must equal CATALOG_BY_APP[${app}].workflow`
    );
  }
  // L4 part 2: checkAutomaticPublicationHold fails closed when sharedWorkflow is omitted for a catalog app
  const missingShared = checkAutomaticPublicationHold('roadmap');
  assert.equal(missingShared.held, true);
  assert.match(missingShared.reason, /missing sharedWorkflow/u);
  const withShared = checkAutomaticPublicationHold('roadmap', {
    sharedWorkflow: CATALOG_BY_APP.roadmap.workflow,
  });
  assert.equal(withShared.held, false);
});

test('selects only affected app for isolated app change', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/lms/src/routes/index.tsx'],
    log: () => {},
  });
  assert.equal(res.mode, 'affected');
  assert.deepEqual(res.apps, ['lms']);
});

test('Roadmap changes reach Admin and Marketing through roadmap-core', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/roadmap/src/app/page.tsx'],
    checkHold: () => ({ held: false, reason: null }),
    log: () => {},
  });
  assert.equal(res.mode, 'affected');
  assert.deepEqual(res.apps, ['roadmap', 'admin', 'marketing']);
});

test('H1: computePerAppAffectedPlan diffs each app against its own liveSha and carries forward dirty apps', () => {
  const SHA1 = '1'.repeat(40);
  const SHA2 = '2'.repeat(40);
  const SHA3 = '3'.repeat(40);
  // Use currently un-exempted serving apps (roadmap, teach, tools) against
  // live policy, with the GH-446 step-4 carve-out lifted so the per-app diff
  // alone keeps tools out.
  const plan = computePerAppAffectedPlan({
    rootDir: REPO_ROOT,
    headSha: SHA3,
    appStates: [
      { app: 'roadmap', liveSha: SHA1, dirty: false },
      { app: 'teach', liveSha: SHA2, dirty: true },
      { app: 'tools', liveSha: SHA2, dirty: false },
    ],
    diffRange: (base, head) => {
      if (base === SHA1 && head === SHA3) return ['apps/roadmap/src/page.tsx'];
      if (base === SHA2 && head === SHA3) return ['apps/docs/readme.md'];
      return null;
    },
    checkHold: (app, opts) =>
      checkAutomaticPublicationHold(app, { ...opts, carveOutActive: false }),
    log: () => {},
  });
  assert.equal(plan.includes('roadmap'), true);
  assert.equal(plan.includes('teach'), true); // carried forward via dirty!
  assert.equal(plan.includes('tools'), false);
});

test('includes additionalPaths from tuturuuu.ts (e.g. mastermind fleet lib)', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/web/src/lib/mastermind/fleet/status.ts'],
    checkHold: () => ({ held: false, reason: null }),
  });
  assert.equal(res.mode, 'affected');
  assert.ok(res.apps.includes('mastermind'));
});

test('fails open to all unheld admitted apps on config, lockfile, workflow, tuturuuu.ci.ts, or classifier error', () => {
  const unheldAdmitted = MAIN_FOLLOW_ADMITTED_APPS.filter(
    (app) =>
      !checkAutomaticPublicationHold(app, {
        sharedWorkflow: APP_WORKFLOWS[app],
      }).held
  );
  assert.ok(unheldAdmitted.length > 0);
  for (const file of [
    'bun.lock',
    'package.json',
    'turbo.json',
    '.github/workflows/wave1-native-production.yaml',
    'tuturuuu.ci.ts',
    'tuturuuu.ts',
  ]) {
    const res = computeAffectedMainFollowApps({
      rootDir: REPO_ROOT,
      changedFiles: [file],
      log: () => {},
    });
    assert.equal(res.mode, 'all', file);
    assert.deepEqual(res.apps, unheldAdmitted, file);
  }
  const errRes = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    base: '0'.repeat(40),
    head: 'f'.repeat(40),
    log: () => {},
  });
  assert.equal(errRes.mode, 'all');
  assert.deepEqual(errRes.apps, unheldAdmitted);
});

test('excludes held/excluded apps even when their directory changes', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/meet/src/page.tsx'],
  });
  assert.equal(res.mode, 'affected');
  assert.equal(res.apps.includes('meet'), false);
});
