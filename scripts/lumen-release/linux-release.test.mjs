import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkRuntimes, placeRuntimes } from './runtimes.mjs';
import { checkStart } from './start.mjs';
import {
  acceptStandalone,
  checkStandalone,
  MAC_PROGRAM,
  STANDALONE_FILES,
} from './standalone.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const pins = JSON.parse(
  await readFile(new URL('runtimes.json', import.meta.url), 'utf8')
);

async function folder(t) {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-linux-release-'));
  t.after(() => rm(directory, { recursive: true }));
  return directory;
}

/** One build's folder. Every file holds its own name unless told otherwise. */
async function programs(t, changed = {}) {
  const directory = await folder(t);
  const files = {
    ...Object.fromEntries(STANDALONE_FILES.map((name) => [name, name])),
    VERSION: '0.6.2\n',
    ...changed,
  };
  const list = STANDALONE_FILES.map(
    (name) => `${sha256(files[name])}  ${name}\n`
  ).join('');
  for (const [name, text] of Object.entries(files))
    await writeFile(join(directory, name), text);
  await writeFile(join(directory, 'SHA256SUMS'), list);
  return { directory, reported: { sums: sha256(list), version: '0.6.2' } };
}
const tested = sha256(MAC_PROGRAM);

const commit = 'a'.repeat(40);
const start = {
  expected: commit,
  tested: 'b'.repeat(64),
  commit,
  main: `${commit}\trefs/heads/main\n`,
};

test('a run starts for the head of main and a tested program', () => {
  checkStart(start);
});

test('a commit that is not the head of main is refused', () => {
  const other = 'c'.repeat(40);
  assert.throws(
    () => checkStart({ ...start, main: `${other}\trefs/heads/main\n` }),
    /not the head of main/u
  );
  assert.throws(
    () => checkStart({ ...start, main: `${commit}\trefs/heads/other\n` }),
    /not the head of main/u
  );
  assert.throws(
    () => checkStart({ ...start, main: '' }),
    /not the head of main/u
  );
  assert.throws(
    () => checkStart({ ...start, commit: other }),
    /another commit/u
  );
  for (const expected of [
    undefined,
    '',
    'main',
    commit.slice(0, 7),
    `${commit}\n`,
  ])
    assert.throws(() => checkStart({ ...start, expected }), /full SHA/u);
});

test('a run without the SHA-256 of a tested program is refused', () => {
  for (const tested of [
    undefined,
    '',
    ' ',
    'any',
    'b'.repeat(63),
    'B'.repeat(64),
  ])
    assert.throws(() => checkStart({ ...start, tested }), /Pass the SHA-256/u);
});

test('the tested program of this run is accepted', async (t) => {
  const { directory, reported } = await programs(t);
  assert.deepEqual(await checkStandalone(directory, tested), reported);
  await acceptStandalone(directory, tested, reported);
});

test('a program that differs from the tested one is refused', async (t) => {
  const { directory, reported } = await programs(t, { [MAC_PROGRAM]: 'other' });
  for (const check of [checkStandalone, acceptStandalone])
    await assert.rejects(
      check(directory, tested, reported),
      /the tested program is/u
    );
});

test('without a tested program nothing is accepted', async (t) => {
  const { directory, reported } = await programs(t);
  for (const value of [
    undefined,
    '',
    'any',
    tested.toUpperCase(),
    `${tested}\n`,
  ])
    for (const check of [checkStandalone, acceptStandalone])
      await assert.rejects(
        check(directory, value, reported),
        /Pass the SHA-256/u
      );
});

test('a file changed after the build is refused, with or without a new list', async (t) => {
  for (const name of STANDALONE_FILES.filter((item) => item !== MAC_PROGRAM)) {
    const { directory, reported } = await programs(t);
    await writeFile(join(directory, name), 'changed');
    await assert.rejects(
      acceptStandalone(directory, tested, reported),
      /differ from SHA256SUMS/u
    );
    const other = await programs(t, { [name]: 'changed' });
    await assert.rejects(
      acceptStandalone(other.directory, tested, reported),
      /differ from the build job/u
    );
  }
});

test('an extra or missing file is refused', async (t) => {
  const { directory, reported } = await programs(t, { 'extra.dylib': 'extra' });
  await assert.rejects(
    acceptStandalone(directory, tested, reported),
    /Unexpected set of programs/u
  );
  await rm(join(directory, 'extra.dylib'));
  await rm(join(directory, 'install.sh'));
  await assert.rejects(
    acceptStandalone(directory, tested, reported),
    /Unexpected set of programs/u
  );
});

test('a build job that reported nothing, or another version, is refused', async (t) => {
  const { directory, reported } = await programs(t);
  for (const value of [
    undefined,
    {},
    { version: '0.6.2' },
    { sums: reported.sums },
  ])
    await assert.rejects(
      acceptStandalone(directory, tested, value),
      /did not report/u
    );
  await assert.rejects(
    acceptStandalone(directory, tested, { ...reported, version: '0.6.1' }),
    /differ from the build job/u
  );
});

/** A cache with small stand-ins, and the pins that belong to them. */
async function cache(t) {
  const directory = await folder(t);
  const files = {};
  for (const name of Object.keys(pins.files)) {
    await writeFile(join(directory, `${name}-v${pins.bun}`), name);
    files[name] = { program: sha256(name) };
  }
  await mkdir(join(directory, 'bun-types@1.4.5@@@1'));
  return { directory, pins: { ...pins, files } };
}

test('only the pinned Bun runtimes may be in the cache', async (t) => {
  const { directory, pins: own } = await cache(t);
  await checkRuntimes(directory, own);
  const mac = join(directory, `bun-darwin-aarch64-v${pins.bun}`);
  await writeFile(mac, 'changed');
  await assert.rejects(
    checkRuntimes(directory, own),
    /Another bun-darwin-aarch64/u
  );
  await rm(mac);
  await assert.rejects(checkRuntimes(directory, own), /Unexpected set/u);
  await writeFile(mac, 'bun-darwin-aarch64');
  await writeFile(join(directory, 'bun-darwin-aarch64-v1.4.5'), 'x');
  await assert.rejects(checkRuntimes(directory, own), /Unexpected set/u);
});

test('a fetched runtime with another digest is never unpacked', async (t) => {
  const directory = await folder(t);
  const commands = [];
  await assert.rejects(
    placeRuntimes(
      join(directory, 'cache'),
      join(directory, 'temp'),
      (command, args) => {
        commands.push(command);
        if (command === 'curl')
          writeFileSync(args[args.indexOf('-o') + 1], 'other');
      }
    ),
    /Another bun-darwin-aarch64\.zip/u
  );
  assert.deepEqual(commands, ['curl']);
});

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/lumen-linux-release.yaml');
const jobs = Object.fromEntries(
  workflow
    .split('\njobs:\n')[1]
    .split(/^ {2}(?=\w+:$)/mu)
    .filter(Boolean)
    .map((job) => [job.slice(0, job.indexOf(':')), job])
);
const steps = (job) => job.split('\n      - ').slice(1);

test('the pins are the ones of the release on Macs and of the build', async () => {
  const mac = await read('.github/workflows/lumen-release.yaml');
  assert.ok(
    mac.includes(`${pins.files['bun-darwin-aarch64'].archive}  bun.zip`)
  );
  const electron = /([0-9a-f]{64}) {2}(?:\S*\/)?electron\.zip/u;
  assert.equal(electron.exec(jobs.sign)[1], electron.exec(mac)[1]);
  assert.ok(workflow.includes(`test "$(bun --version)" = ${pins.bun}\n`));
  assert.ok(workflow.includes(`/bun-v${pins.bun}/bun-linux-x64.zip`));
  const build = await read('apps/lumen/app/release/build.ts');
  const targets = [
    ...build.matchAll(/^ {2}'lumen-[^']+': '(bun-[^']+)'/gmu),
  ].map(([, name]) => name.replace('arm64', 'aarch64'));
  assert.deepEqual(targets.sort(), Object.keys(pins.files).sort());
});

test('only a chosen commit on main is released, by hand', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.equal(on.match(/required: true/gu).length, 2);
  assert.deepEqual(Object.keys(jobs), ['build', 'test', 'sign']);
  for (const [name, job] of Object.entries(jobs)) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.doesNotMatch(condition, /\|\||always\(\)|!/u);
    if (name !== 'sign')
      assert.match(condition, /github\.sha == inputs\.expected_sha/u);
  }
  assert.match(jobs.sign, /^ {4}needs: \[build, test\]$/mu);
  assert.match(
    jobs.sign,
    /needs\.build\.result == 'success' && needs\.test\.result == 'success'$/mu
  );
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(workflow.match(/permissions:/gu).length, 1);
  assert.doesNotMatch(workflow, /: write|continue-on-error/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
});

test('text from the run never becomes part of a command', () => {
  for (const block of workflow.matchAll(
    /^( +)(?:- )?run: (.*(?:\n(?:\1 .*|(?=\n)))*)/gmu
  ))
    assert.doesNotMatch(block[2], /\$\{\{/u);
});

test('nothing is taken from a cache that other runs can write', () => {
  assert.doesNotMatch(workflow, /actions\/cache|^ +cache:|restore-keys/mu);
  assert.equal(
    workflow.split('package-manager-cache: false').length,
    workflow.split('actions/setup-node@').length
  );
  assert.doesNotMatch(workflow, /self-hosted|run-id:|github-token:/u);
});

test('the Mac job checks the program before it assembles and signs', () => {
  const order = steps(jobs.sign);
  const at = (text) => {
    const found = order.flatMap((step, index) =>
      step.includes(text) ? [index] : []
    );
    assert.equal(found.length, 1, text);
    return found[0];
  };
  const accept = at('standalone.mjs accept');
  assert.ok(at('actions/download-artifact@') < accept);
  assert.ok(accept < at('package-mac.mjs'));
  assert.ok(at('package-mac.mjs') < at('sign.mjs'));
  assert.match(
    order[accept],
    /LUMEN_TESTED_SHA256: \$\{\{ inputs\.tested_sha256 \}\}/u
  );
  assert.match(
    order[accept],
    /LUMEN_STANDALONE_SUMS: \$\{\{ needs\.build\.outputs\.sums \}\}/u
  );
  assert.match(
    order[at('sign.mjs')],
    /LUMEN_BUNDLE_SHA256: \$\{\{ steps\.bundle\.outputs\.sha256 \}\}/u
  );
  const assemble = order[at('package-mac.mjs')];
  const checked = assemble.search(
    /\n {10}echo "[0-9a-f]{64} {2}\$RUNNER_TEMP\/electron\.zip" \| shasum -a 256 -c -\n/u
  );
  assert.ok(checked > 0 && checked < assemble.indexOf('ditto -x'));
  assert.ok(assemble.includes('set -euo pipefail'));
});

test('credentials reach one step of a job that runs no dependency code and no built program', () => {
  for (const job of [jobs.build, jobs.test])
    assert.doesNotMatch(job, /secrets\.|vars\.|environment:/u);
  assert.match(jobs.sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = steps(jobs.sign).filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.match(
    privileged[0],
    /\n {8}run: node scripts\/lumen-release\/sign\.mjs$/u
  );
  assert.doesNotMatch(jobs.sign, /\b(?:bun|npm|npx|smoke\.py|python3) /u);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});

test('the build compares its runtimes and its program before it hands them over', () => {
  const { build } = jobs;
  const [, , first] = steps(build);
  assert.match(first, /LUMEN_EXPECTED_SHA: \$\{\{ inputs\.expected_sha \}\}/u);
  assert.match(
    first,
    /LUMEN_TESTED_SHA256: \$\{\{ inputs\.tested_sha256 \}\}/u
  );
  assert.match(first, /\n {8}run: node scripts\/lumen-release\/start\.mjs$/u);
  const order = [
    'runtimes.mjs" place',
    'bun release/build.ts',
    'runtimes.mjs" check',
    'standalone.mjs report',
    'actions/upload-artifact@',
  ].map((text) => build.indexOf(text));
  assert.ok(order.every((place, index) => place > (order[index - 1] ?? 0)));
  assert.match(build, /bun install --frozen-lockfile --ignore-scripts\n/u);
  assert.match(jobs.test, /bun install --frozen-lockfile --ignore-scripts\n/u);
});

test('the four parts are the whole of the types and tests', async () => {
  const { scripts } = JSON.parse(await read('apps/lumen/app/package.json'));
  assert.equal(scripts.verify, 'bun run typecheck && bun run test');
  assert.equal(scripts.test, 'bun test --timeout 60000 ./test');
  assert.match(jobs.test, /^ {8}part: \[1, 2, 3, 4\]$/mu);
  assert.doesNotMatch(jobs.test, /exclude:|fail-fast/u);
  assert.ok(
    jobs.test.includes(
      'if [ "$PART" = 1 ]; then bun run typecheck; fi\n          bun test --timeout 60000 "--shard=$PART/4" ./test\n'
    )
  );
});
