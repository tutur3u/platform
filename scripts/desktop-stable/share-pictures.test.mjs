import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PICTURES, RUN, locksOf, sharePictures } from './share-pictures.mjs';
import { checkRecipient, handoverRecipient } from './transport.mjs';

const KEY = 'AGE-SECRET-KEY-MADE-UP';
const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Looks like a locked file, and holds its words readable behind the head. */
const locked = (words, locks) =>
  Buffer.from(
    `age-encryption.org/v1\n${'-> X25519 made-up\nbody\n'.repeat(locks)}--- mac\n${words}`
  );
const wordsOf = (bytes) =>
  Buffer.from(bytes.toString().split('--- mac\n')[1] ?? '');

function given(t, change = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'share-pictures-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const all = PICTURES.map(({ name }) => {
    const bytes = locked(`made-up picture of ${name}`, 1);
    mkdirSync(join(temp, 'incoming', name), { recursive: true });
    writeFileSync(join(temp, 'incoming', name, 'pictures.age'), bytes);
    return { name, size: bytes.length, sha256: sum(bytes) };
  });
  const calls = [];
  const age = (program, args, options) => {
    calls.push({ program, args, options });
    if (args[0] === '-d') return wordsOf(readFileSync(args.at(-1)));
    return locked(options.input, args.filter((one) => one === '-r').length);
  };
  const env = { RUNNER_TEMP: temp, STABLE_CHECK_AGE_KEY: ` ${KEY}\n` };
  return {
    all,
    calls,
    env,
    temp,
    run: () => sharePictures(env, change.age?.(age) ?? age, all),
  };
}

test('each picture is locked to both keys and nothing open is written', (t) => {
  const { calls, env, run, temp } = given(t);
  const lines = run();
  assert.equal(lines.length, 3);
  assert.equal(env.STABLE_CHECK_AGE_KEY, undefined);
  assert.deepEqual(readdirSync(temp).sort(), ['incoming', 'shared']);
  const names = PICTURES.map(({ name }) => `${name}.age`);
  assert.deepEqual(readdirSync(join(temp, 'shared')).sort(), names.sort());
  const locks = calls.filter(({ args }) => args[0] !== '-d');
  assert.equal(locks.length, 3);
  for (const { args } of locks)
    assert.deepEqual(args, [
      ...['-r', checkRecipient()],
      ...['-r', handoverRecipient()],
    ]);
  // Once to open it, and once to compare what was written.
  assert.equal(calls.length, 9);
  for (const { args, options } of calls) {
    assert.doesNotMatch(args.join(' '), /SECRET/u);
    assert.ok(!args.includes('-o'));
    assert.deepEqual(options.env, { PATH: '/usr/bin:/bin' });
    assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe']);
  }
  for (const line of lines) {
    assert.match(
      line,
      /^stable-pictures-[\d.]+-\d+: \d+ bytes [a-f0-9]{64} -> \d+ bytes [a-f0-9]{64}$/u
    );
    assert.doesNotMatch(line, /SECRET|made-up/u);
  }
});

test('another file, one more or one less stops it before a key is used', (t) => {
  const cases = [
    ({ temp, all }) =>
      writeFileSync(
        join(temp, 'incoming', all[2].name, 'pictures.age'),
        locked('something else', 1)
      ),
    ({ temp }) => mkdirSync(join(temp, 'incoming', 'more')),
    ({ temp, all }) =>
      writeFileSync(join(temp, 'incoming', all[0].name, 'more'), ''),
    ({ temp, all }) =>
      rmSync(join(temp, 'incoming', all[1].name), { recursive: true }),
    ({ env }) => {
      env.STABLE_CHECK_AGE_KEY = ' ';
    },
  ];
  for (const change of cases) {
    const it = given(t);
    change(it);
    assert.throws(it.run);
    assert.deepEqual(it.calls, []);
    assert.equal(existsSync(join(it.temp, 'shared')), false);
  }
});

test('a missing lock or another content is noticed', (t) => {
  const isLock = (args) => args[0] !== '-d';
  const oneLock = given(t, {
    age: (age) => (program, args, options) =>
      isLock(args) ? locked(options.input, 1) : age(program, args, options),
  });
  assert.throws(oneLock.run, /lock is missing/u);
  const other = given(t, {
    age: (age) => (program, args, options) =>
      isLock(args) ? locked('other', 2) : age(program, args, options),
  });
  assert.throws(other.run, /something else/u);
  assert.throws(() => locksOf(Buffer.from('made up')), /no locked file/u);
});

test('the workflow takes these three files and gives the key to one step', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/desktop-stable-pictures.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const ids = PICTURES.map(({ artifact }) => artifact).join();
  assert.ok(workflow.includes(`          artifact-ids: ${ids}\n`));
  assert.ok(workflow.includes(`          run-id: ${RUN}\n`));
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n\n/mu);
  assert.doesNotMatch(
    workflow,
    /inputs|: write\b|write-all|continue-on-error/u
  );
  assert.deepEqual(workflow.match(/secrets\.\w+/gu), [
    'secrets.STABLE_CHECK_AGE_KEY',
  ]);
  const steps = workflow.split('\n      - ');
  const [withKey] = steps.filter((step) => step.includes('secrets.'));
  assert.match(
    withKey,
    /\n {8}run: node scripts\/desktop-stable\/share-pictures\.mjs$/u
  );
  const uploads = steps.filter((step) => step.includes('upload-artifact@'));
  assert.equal(uploads.length, 1);
  assert.match(
    uploads[0],
    /^ {10}path: \$\{\{ runner\.temp \}\}\/shared\/\*\.age$/mu
  );
  assert.doesNotMatch(uploads[0], /^ {8}if:/mu);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});
