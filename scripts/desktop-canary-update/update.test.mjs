import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isGone, judgeControl, judgeUpdate, ofTheApp } from './look.mjs';
import { only, row, SCREEN } from './screen.mjs';

/** The commits that Canary 54 and 56 were built from. */
const BUILDS = {
  54: '2a76accc786d',
  56: '63e1ec4642c5',
};
const here = import.meta.dirname;
const git = (...args) =>
  execFileSync('git', ['-C', here, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
const has = (commit) =>
  spawnSync('git', ['-C', here, 'cat-file', '-e', `${commit}^{commit}`])
    .status === 0;

for (const [build, commit] of Object.entries(BUILDS))
  test(`Canary ${build} has every screen word`, (t) => {
    // A shallow clone can't say. REQUIRE_SOURCE=1 makes that a failure.
    if (!has(commit) && !process.env.REQUIRE_SOURCE)
      return t.skip(`commit ${commit} is not in this clone`);
    for (const [key, { text, file }] of Object.entries(SCREEN)) {
      const source = git('show', `${commit}:${file}`);
      const isThere = [`'${text}'`, `"${text}"`].some((one) =>
        source.includes(one)
      );
      assert.ok(isThere, `${key}: “${text}” is not in ${file}`);
    }
  });

test('the test looks only for words of the list', () => {
  const script = readFileSync(join(here, 'update.mjs'), 'utf8');
  const used = [
    ...script.matchAll(
      /(?:only|SCREEN\.|press\(started, |find\(started, |menu\(started, )\(?'?([A-Za-z]+)/gu
    ),
  ]
    .map(([, key]) => key)
    .filter((key) => !['started', 'key', 'const', 'marker'].includes(key));
  assert.ok(used.length > 10);
  for (const key of used) assert.ok(SCREEN[key], `${key} is not in the list`);
});

test('a pattern means the word and nothing else', () => {
  assert.match('Nothing planned today.', new RegExp(only('nothingToday'), 'u'));
  assert.doesNotMatch(
    'Nothing planned todays',
    new RegExp(only('nothingToday'), 'u')
  );
  assert.match('Note one Page', new RegExp(row('Note one'), 'u'));
});

const verdict = (env) =>
  spawnSync(process.execPath, [join(here, 'verdict.mjs'), 'run'], {
    env: { PATH: process.env.PATH, ...env },
  }).status;
test('green needs the update, the control, the exchange and one attempt', () => {
  const good = {
    UPDATE: 'GREEN',
    CONTROL: 'LOSS SEEN',
    EXCHANGE: 'GREEN',
    JOBS: 'success',
    ATTEMPT: '1',
  };
  assert.equal(verdict(good), 0);
  for (const bad of [
    { UPDATE: 'RED' },
    { CONTROL: 'NOT TESTED' },
    { EXCHANGE: 'RED' },
    { JOBS: 'failure' },
    { ATTEMPT: '2' },
  ])
    assert.equal(verdict({ ...good, ...bad }), 1);
});

test('the update looks for a key of each app, and removes both', () => {
  const script = readFileSync(join(here, 'update.mjs'), 'utf8');
  const from = (name) =>
    script.split(`async function ${name}(`)[1].split('\n}\n')[0];
  assert.match(
    from('prepare'),
    /newKeychain\(\);\s+keys\.assertFresh\(\)[^]*older app: first start/u
  );
  const steps = from('update')
    .split('await step(')
    .filter((one) => one.includes('keys.'))
    .map((one) => [
      /withEngine\('(\w+)'/u.exec(one)?.[1],
      ...[...one.matchAll(/keys\.(\w+)\((?:engine, (\w+))?/gu)].map(
        ([, what, which]) => (which ? `${what} ${which}` : what)
      ),
    ]);
  assert.deepEqual(steps, [
    ['before', 'save OLDER_KEY'],
    ['after', 'find older', 'save NEWER_KEY'],
    ['after', 'find older', 'find newer', 'remove one'],
    ['after', 'gone one', 'assertRan'],
  ]);
  const at = ['keys.save(engine, OLDER_KEY)', 'replace);', 'keys.find('].map(
    (one) => from('update').indexOf(one)
  );
  assert.ok(at[0] !== -1 && at[0] < at[1] && at[1] < at[2]);
});

const app = ({ shows, hasOnly }) => ({ shows: () => shows, hasOnly });
const unread = () => {
  throw Object.assign(new Error('unread'), { word: 'NOT TESTED' });
};

test('an unread page is never a loss', () => {
  assert.equal(isGone(app({ shows: true }), 'm', 'p'), false);
  assert.equal(
    isGone(app({ shows: false, hasOnly: () => true }), 'm', 'p'),
    true
  );
  assert.throws(
    () => isGone(app({ shows: false, hasOnly: unread }), 'm', 'p'),
    {
      word: 'NOT TESTED',
    }
  );
});

test('one missing entry is red after the update', () => {
  assert.equal(judgeUpdate([]), 'GREEN');
  assert.throws(() => judgeUpdate(['task']), { word: 'RED' });
});

test('the control needs exactly all entries to be missing', () => {
  assert.equal(judgeControl(['a', 'b'], ['a', 'b']), 'LOSS SEEN');
  assert.throws(() => judgeControl(['a'], ['a', 'b']), { word: 'RED' });
  assert.throws(() => judgeControl([], []), { word: 'NOT TESTED' });
});

test('a step that is missing, late or skipped is never green', () => {
  const good = {
    UPDATE: 'GREEN',
    CONTROL: 'LOSS SEEN',
    EXCHANGE: 'GREEN',
    JOBS: 'success',
    ATTEMPT: '1',
  };
  for (const bad of [
    { UPDATE: '' },
    { CONTROL: '' },
    { EXCHANGE: '' },
    { UPDATE: 'NOT TESTED' },
    { JOBS: 'cancelled' },
    { JOBS: 'skipped' },
  ])
    assert.equal(verdict({ ...good, ...bad }), 1);
});

test('a helper outside the app folder is still a process of the app', () => {
  const list = [
    ' 10 /usr/bin/ruby /Users/x/Library/Application Support/Tuturuuu (Canary)/Updates/swap',
    ' 11 /bin/zsh -l',
  ].join('\n');
  assert.equal(ofTheApp(list, 'Tuturuuu (Canary)').length, 1);
});
