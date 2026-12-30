import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { only, row, SCREEN, within } from './screen.mjs';

/** Canary 56. */
const COMMIT = '63e1ec4642c5';
const here = import.meta.dirname;
const git = (...args) =>
  execFileSync('git', ['-C', here, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });

test('Canary 56 has every screen word', (t) => {
  // A shallow clone can't say. REQUIRE_SOURCE=1 makes that a failure.
  const has =
    spawnSync('git', ['-C', here, 'cat-file', '-e', `${COMMIT}^{commit}`])
      .status === 0;
  if (!has && !process.env.REQUIRE_SOURCE)
    return t.skip(`commit ${COMMIT} is not in this clone`);
  const missing = Object.entries(SCREEN).filter(([, { text, file, part }]) => {
    const source = git('show', `${COMMIT}:${file}`);
    const forms = part ? [text] : [`'${text}'`, `"${text}"`];
    return !forms.some((one) => source.includes(one));
  });
  assert.deepEqual(
    missing.map(([key, { text }]) => `${key}: ${text}`),
    []
  );
});

test('the steps look only for words of the list', () => {
  const script = readFileSync(join(here, 'steps.mjs'), 'utf8');
  const used = [
    ...script.matchAll(
      /(?:only\(|within\(|SCREEN\.|\btap\(|\bword\(|\bfill\(|\bpart\(|\bsettings\(|\bgone\()'?([A-Za-z]+)/gu
    ),
  ]
    .map(([, key]) => key)
    .filter((key) => SCREEN[key] === undefined)
    .filter(
      (key) =>
        ![
          'key',
          'name',
          'field',
          'place',
          'marker',
          'titleKey',
          'bodyKey',
          'const',
          'workspace',
        ].includes(key)
    );
  assert.deepEqual(used, []);
});

test('templates are filled, and a pattern means only its word', () => {
  const name = 'Garden 2';
  assert.match(
    `Delete the project “${name}”?`,
    new RegExp(only('deleteProjectTitle', { name }), 'u')
  );
  assert.match(
    'Delete “Tomatoes 2”?',
    new RegExp(only('deleteRecordTitle', { name: 'Tomatoes 2' }), 'u')
  );
  assert.match(
    'Actions for Garden',
    new RegExp(only('actionsFor', { name: 'Garden' }), 'u')
  );
  assert.doesNotMatch(
    'Actions for Garden 2',
    new RegExp(only('actionsFor', { name: 'Garden' }), 'u')
  );
  assert.doesNotMatch('Delete…', new RegExp(only('yesDelete'), 'u'));
  assert.doesNotMatch('Export All', new RegExp(only('export'), 'u'));
  assert.match(
    'x You are using this project now. Another one opens instead. y',
    new RegExp(within('inUseNow'), 'u')
  );
  assert.match('Open Garden', new RegExp(only('openOne', { name: 'Garden' }), 'u'));
  assert.doesNotMatch('Open Garden 2', new RegExp(only('openOne', { name: 'Garden' }), 'u'));
  assert.match('New project in Personal', new RegExp(only('newProject', { workspace: 'Personal' }), 'u'));
  assert.match('Tomatoes Notes', new RegExp(row('Tomatoes'), 'u'));
});

const verdict = (env) =>
  spawnSync(process.execPath, [join(here, 'verdict.mjs'), 'run'], {
    env: { PATH: process.env.PATH, ...env },
  }).status;
test('green needs both parts, the control and one attempt', () => {
  const good = {
    UNSENT: 'GREEN',
    LIBRARY: 'GREEN',
    CONTROL: 'LOSS SEEN',
    JOBS: 'success',
    ATTEMPT: '1',
  };
  assert.equal(verdict(good), 0);
  for (const bad of [
    { UNSENT: 'RED' },
    { LIBRARY: '' },
    { CONTROL: 'NOT TESTED' },
    { JOBS: 'skipped' },
    { ATTEMPT: '2' },
  ])
    assert.equal(verdict({ ...good, ...bad }), 1);
});
