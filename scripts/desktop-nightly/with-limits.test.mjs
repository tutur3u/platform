import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const at = (name) => join(import.meta.dirname, name);
const runs = (script) => {
  const begun = Date.now();
  const { status, stdout } = spawnSync(
    process.execPath,
    [at('with-limits.mjs'), script],
    { encoding: 'utf8', timeout: 30_000 }
  );
  return { status, stdout, seconds: (Date.now() - begun) / 1000 };
};

test('a check that is blocked ends within its limit, and fails', () => {
  const { status, stdout, seconds } = runs(at('stuck.mjs'));
  assert.equal(status, 1);
  assert.match(stdout, /^START stuck \(limit 3 s, free /mu);
  assert.match(stdout, /^FAIL limit \(stuck, 3 s\)$/mu);
  assert.doesNotMatch(stdout, /PASS end/u);
  assert.ok(seconds < 15, `${seconds}`);
});

test('a check passes only with its end and without a failure', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'with-limits-'));
  t.after(() => rm(folder, { recursive: true }));
  const script = join(folder, 'check.mjs');
  for (const [text, status] of [
    ["console.log('PART one 9');console.log('PASS end (1 s)')", 0],
    ["console.log('PART one 9');console.log('PASS other')", 1],
    ["console.log('PASS end (1 s)');process.exitCode = 1", 1],
    ["console.log('PASS end');process.kill(process.pid, 'SIGKILL')", 1],
  ]) {
    await writeFile(script, text);
    assert.equal(runs(script).status, status, text);
  }
});

test('the copy is checked by hand, read-only and without credentials', async () => {
  const path = '../../.github/workflows/desktop-nightly-without-copy.yaml';
  const check = await readFile(at(path), 'utf8');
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
  assert.match(
    check,
    /github\.ref == 'refs\/heads\/iris\/desktop-103-copy-20261226'/u
  );
  assert.match(check, /persist-credentials: false/u);
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  assert.doesNotMatch(check, /upload-artifact|\bgh /u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // The zip is the allowed one before anything of it is unpacked.
  const sum = check.indexOf('echo "$EXPECTED_SHA256  expected/');
  assert.ok(sum > 0 && sum < check.indexOf('ditto -x -k'));
  // The log is public: names of checks, numbers and fixed words.
  const files = ['takeover-use.mjs', 'takeover-check.mjs'];
  const texts = files.map((name) => readFile(at(name), 'utf8'));
  const script = (await Promise.all(texts)).join('');
  assert.deepEqual(script.match(/console\.[^;]+;/gu), [
    'console.log(`PART ${name} ${seconds}`);',
    "console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);",
    'console.log(line);',
    'console.log(lineOf(name, answer));',
    "console.log(`FIELDS ${name} ${kinds.sort().join(' ')}`);",
  ]);
});
