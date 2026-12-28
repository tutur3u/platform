import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRAMMING_APPS,
  suspiciousEmptySelection,
  selectProgrammingApps,
} from './select-programming-apps.mjs';

test('mode all selects all six programming apps', () => {
  assert.deepEqual(PROGRAMMING_APPS, [
    'web',
    'learn',
    'admin',
    'mail',
    'contacts',
    'tasks',
  ]);
  assert.deepEqual(
    selectProgrammingApps({
      mode: 'all',
      apps: [],
      reason: 'full build trigger',
    }),
    [...PROGRAMMING_APPS]
  );
});

test('a calendar-only change selects no programming apps', () => {
  assert.deepEqual(
    selectProgrammingApps({
      mode: 'affected',
      apps: ['apps/calendar'],
      reason: 'workspace and documentation changes',
    }),
    []
  );
});

test('a web change selects web', () => {
  assert.deepEqual(
    selectProgrammingApps({
      mode: 'affected',
      apps: ['apps/web'],
      reason: 'workspace and documentation changes',
    }),
    ['web']
  );
});

test('invalid selections cannot produce an empty successful matrix', () => {
  for (const selection of [
    undefined,
    {},
    { mode: 'unknown', apps: [] },
    { mode: 'affected', apps: [null] },
    { mode: 'affected', apps: ['web'] },
  ]) {
    assert.throws(() => selectProgrammingApps(selection));
  }
});

test('empty app builds require explicit proof of a test-only diff when code changed', () => {
  const selection = { mode: 'affected', apps: [] };
  assert.equal(suspiciousEmptySelection(selection, true), true);
  assert.equal(
    suspiciousEmptySelection({ ...selection, packageTestsOnly: 'true' }, true),
    true
  );
  assert.equal(
    suspiciousEmptySelection({ ...selection, packageTestsOnly: true }, true),
    false
  );
});
