import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  productionAppExclusions,
  productionPublicationExemptions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import {
  computeAffectedMainFollowApps,
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

test('MAIN_FOLLOW_ADMITTED_APPS aligns with tuturuuu.ci.ts policy and main-follow-targets.ts', () => {
  assert.ok(MAIN_FOLLOW_ADMITTED_APPS.length > 0);
  for (const excluded of [
    ...Object.keys(productionAppExclusions),
    ...Object.keys(productionPublicationExemptions),
    'meet',
    'contacts',
    'whiteboards',
    'wiki',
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
  const targetsSrc = readFileSync(
    path.join(REPO_ROOT, 'apps/deploy-coordinator/src/main-follow-targets.ts'),
    'utf8'
  );
  for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
    assert.ok(targetsSrc.includes(`'${app}'`), app);
  }
});

test('selects only affected app for isolated app change', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/tasks/src/app/page.tsx'],
  });
  assert.equal(res.mode, 'affected');
  assert.deepEqual(res.apps, ['tasks']);
});

test('H1: computePerAppAffectedPlan diffs each app against its own liveSha and carries forward dirty apps', () => {
  const SHA1 = '1'.repeat(40);
  const SHA2 = '2'.repeat(40);
  const SHA3 = '3'.repeat(40);
  // Suppose apps is live at SHA1 (changed at SHA2 -> diff SHA1..SHA3 touches apps/apps),
  // tasks is live at SHA2 (only dirty=true from prior failure, untouched in SHA2..SHA3),
  // and mail is live at SHA2 (untouched in SHA2..SHA3 and not dirty).
  const plan = computePerAppAffectedPlan({
    rootDir: REPO_ROOT,
    headSha: SHA3,
    appStates: [
      { app: 'apps', liveSha: SHA1, dirty: false },
      { app: 'tasks', liveSha: SHA2, dirty: true },
      { app: 'mail', liveSha: SHA2, dirty: false },
    ],
    diffRange: (base, head) => {
      if (base === SHA1 && head === SHA3) return ['apps/apps/src/page.tsx'];
      if (base === SHA2 && head === SHA3) return ['apps/docs/readme.md'];
      return null;
    },
  });
  assert.equal(plan.includes('apps'), true);
  assert.equal(plan.includes('tasks'), true); // carried forward via dirty!
  assert.equal(plan.includes('mail'), false);
});

test('includes additionalPaths from tuturuuu.ts (e.g. mastermind fleet lib)', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/web/src/lib/mastermind/fleet/status.ts'],
  });
  assert.equal(res.mode, 'affected');
  assert.ok(res.apps.includes('mastermind'));
});

test('fails open to all admitted apps on config, lockfile, workflow, tuturuuu.ci.ts, or classifier error', () => {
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
    });
    assert.equal(res.mode, 'all', file);
    assert.deepEqual(res.apps, [...MAIN_FOLLOW_ADMITTED_APPS], file);
  }
  const errRes = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    base: '0'.repeat(40),
    head: 'f'.repeat(40),
  });
  assert.equal(errRes.mode, 'all');
  assert.deepEqual(errRes.apps, [...MAIN_FOLLOW_ADMITTED_APPS]);
});

test('excludes held/excluded apps even when their directory changes', () => {
  const res = computeAffectedMainFollowApps({
    rootDir: REPO_ROOT,
    changedFiles: ['apps/meet/src/page.tsx'],
  });
  assert.equal(res.mode, 'affected');
  assert.equal(res.apps.includes('meet'), false);
});
