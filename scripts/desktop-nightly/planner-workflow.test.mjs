import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { OLD_VERSION } from './old-app.mjs';
import { updateFeed } from './release-files.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

test('the planner is checked by hand, read-only and without credentials', async () => {
  const check = await read('.github/workflows/desktop-nightly-planner.yaml');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.match(
    check,
    /^permissions:\n {2}actions: read\n {2}contents: read\n\n/mu
  );
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:/u);
  const machines = check.match(/^ {4}runs-on: .+$/gmu);
  assert.deepEqual(machines, Array(3).fill('    runs-on: macos-latest'));
  const conditions = [...check.matchAll(/^ {4}if: (.+)$/gmu)];
  assert.equal(conditions.length, machines.length);
  for (const [, condition] of conditions) {
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
  }
  // What a person types never becomes a part of a command.
  for (const [, command] of check.matchAll(/^ +run: (.+)$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  assert.equal(
    check.split('persist-credentials: false').length,
    check.split('actions/checkout@').length
  );
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.equal(check.match(/package-manager-cache: false$/gmu).length, 3);
  assert.doesNotMatch(check, /actions\/cache|cache: (?!false)/u);
  // Two locked files with details, the made-up planner, and what the check
  // without a network shows, for one day.
  const kept = check.split('actions/upload-artifact@').slice(1);
  assert.deepEqual(
    kept.map((step) => step.match(/path: .+?\}\}\/[^/]+\/(\S+)/u)[1]),
    ['locked/details.tar.age', 'moved/', 'locked/details.tar.age', 'shown/']
  );
  for (const step of kept) assert.match(step, /^ +retention-days: 1$/mu);
  // The log is public: names of checks and whether there are details.
  const script = await read('scripts/desktop-nightly/planner-check.mjs');
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);",
    "console.log('There is a file with details');",
    "console.log('There is no file with details');",
  ]);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
  // Without this, Node prints what a failed command said.
  for (const [call] of script.matchAll(/execFileSync\([^;]+;/gu))
    assert.match(call, /\.\.\.LIMITS,[^;]*stdio: 'pipe'/u);
  assert.equal(script.match(/\bspawn\(/gu).length, 1);
  assert.match(script, /\bspawn\(command, args, options\)\.on\('error', /u);
});

test('the check without a network gives it back, and says no more than names', async () => {
  const script = await read('scripts/desktop-nightly/offline-check.mjs');
  // The way back is waiting before anything is cut.
  const back = script.indexOf('sleep ${OFF_SECONDS}; pfctl -d');
  const cut = script.indexOf("'pfctl', '-e'");
  assert.ok(back > 0 && back < cut);
  const reconnected = script.indexOf('sleep ${OFF_SECONDS}; for one; do');
  const disconnected = script.indexOf("...ENABLE, service, 'off'");
  assert.ok(reconnected > 0 && reconnected < disconnected);
  // Nothing of the app is left to use the network when it is back.
  const returns = script.match(/^ *networkOn\(\);$/gmu);
  const stopped = script.match(/^ *stopApp\(\);\n *networkOn\(\);$/gmu);
  assert.deepEqual([returns?.length, stopped?.length], [2, 2]);
  const [, off] = script.match(/^const OFF_SECONDS = (\d+);$/mu);
  const [, most] = script.match(/^const MINUTES = (\d+);$/mu);
  assert.ok(Number(off) < 300 && Number(off) < Number(most) * 60);
  // Everything is refused, not only what we thought of.
  assert.match(script, /'set skip on lo0\\nblock return log all\\n'/u);
  assert.match(script, /RUNNER_ENVIRONMENT !== 'github-hosted'/u);
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);",
  ]);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
  for (const [call] of script.matchAll(/execFileSync\([^;]+;/gu))
    assert.match(call, /\.\.\.LIMITS,[^;]*stdio: 'pipe'/u);
  assert.equal(script.match(/\bspawn\(/gu).length, 1);
  assert.match(script, /\bspawn\(command, args, options\)\.on\('error', /u);
});

test('the update is checked by hand, read-only and without credentials', async () => {
  const check = await read('.github/workflows/desktop-nightly-update.yaml');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(
    check,
    /^permissions:\n {2}actions: read\n {2}contents: read\n\n/mu
  );
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:|cache: (?!false)/u);
  assert.deepEqual(check.match(/^ {4}runs-on: .+$/gmu), [
    '    runs-on: macos-latest',
  ]);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(check, /persist-credentials: false/u);
  for (const [, command] of check.matchAll(/^ +run: (.+)$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.match(check, /^ +path: .+\/update\/shown\/$/mu);
  // The log is public: names of checks, numbers and fixed words.
  const script = await read('scripts/desktop-nightly/update-check.mjs');
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);",
  ]);
  assert.match(script, /RUNNER_ENVIRONMENT !== 'github-hosted'/u);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
  for (const [call] of script.matchAll(/execFileSync\([^;]+;/gu))
    assert.match(call, /\.\.\.LIMITS,[^;]*stdio: 'pipe'/u);
});

test('the app without the copy is checked by hand, read-only and without credentials', async () => {
  const check = await read(
    '.github/workflows/desktop-nightly-without-copy.yaml'
  );
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(
    check,
    /^permissions:\n {2}actions: read\n {2}contents: read\n\n/mu
  );
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:|cache: (?!false)/u);
  assert.deepEqual(check.match(/^ {4}runs-on: .+$/gmu), [
    '    runs-on: macos-latest',
  ]);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(check, /persist-credentials: false/u);
  // What a person types never becomes a part of a command, and nothing is kept.
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  assert.doesNotMatch(check, /upload-artifact|\bgh /u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // Both zips are the allowed ones before anything of them runs.
  const sums = ['earlier "$EARLIER_SHA256"', 'expected "$EXPECTED_SHA256"'];
  for (const sum of sums) {
    const place = check.indexOf(`unpack ${sum}`);
    assert.ok(place > 0 && place < check.indexOf('takeover-check.mjs over'));
  }
  // The log is public: names of checks, numbers and fixed words.
  const files = ['takeover-use.mjs', 'takeover-check.mjs'].map((name) =>
    read(`scripts/desktop-nightly/${name}`)
  );
  const script = (await Promise.all(files)).join('');
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);",
    "console.log(`FIELDS ${name} ${kinds.sort().join(' ')}`);",
  ]);
  assert.match(script, /RUNNER_ENVIRONMENT !== 'github-hosted'/u);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
  for (const [call] of script.matchAll(/execFileSync\([^;]+;/gu))
    assert.match(call, /\.\.\.LIMITS,[^;]*stdio: 'pipe'/u);
});

test('the public app updates itself with a sum that is written here', async () => {
  const check = await read('.github/workflows/desktop-public-update.yaml');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(check, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:|cache: (?!false)/u);
  assert.deepEqual(check.match(/^ {4}runs-on: .+$/gmu), [
    '    runs-on: macos-latest',
  ]);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.equal(
    check.split('persist-credentials: false').length,
    check.split('actions/checkout@').length
  );
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.match(check, /^ +path: .+\/update\/shown\/$/mu);
  assert.match(check, /^ +run: node .+\/update-check\.mjs .+ public$/mu);
  // The sum is compared before anything opens the file.
  assert.match(check, /^ {6}OLD_SHA256: [0-9a-f]{64}$/mu);
  const [, asked] = check.match(/^ +(https:\/\/\S+)$/mu);
  const sum = check.indexOf('echo "$OLD_SHA256  ');
  assert.ok(sum > check.indexOf(asked));
  assert.ok(sum < check.indexOf('node scripts/desktop-nightly/update-check'));
  const script = await read('scripts/desktop-nightly/update-check.mjs');
  const [, older] = script.match(/^const PUBLIC = \{ version: '([\d.]+)'/mu);
  const feed = updateFeed(older, '', { sha256: 'a'.repeat(64), size: 1 });
  assert.equal(asked, feed.releases[0].updateTo.url);
  // The release workflow signs another number for its test, never this one.
  assert.notEqual(older, OLD_VERSION);
});
