import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readWorkflow } from '../ci/workflow-yaml-test-helper.js';
import { desktopTests } from './desktop-tests.mjs';
import { CHECKS } from './main-checks.mjs';
import { JOBS } from './publish.mjs';
import { ALLOWED_SKIPS, MAC_TESTS } from './suite.mjs';

const [MAC] = Object.keys(JOBS);
const SEAL =
  'node scripts/lumen-release/seal.mjs seal "$RUNNER_TEMP/lumen-release" "$GITHUB_SHA" "$RUNNER_TEMP/lumen-sealed"';

const workflow = await readFile(
  new URL('../../.github/workflows/lumen-release.yaml', import.meta.url),
  'utf8'
);
const jobs = Object.fromEntries(
  workflow
    .split('\njobs:\n')[1]
    .split(/^ {2}(?=\w+:$)/mu)
    .filter(Boolean)
    .map((job) => [job.slice(0, job.indexOf(':')), job])
);
const { build, sign } = jobs;

test('only a chosen commit on main is released, by hand', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.deepEqual(Object.keys(jobs), ['build', 'test', 'checks', 'sign']);
  for (const [name, job] of Object.entries(jobs)) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.doesNotMatch(condition, /\|\||always\(\)|!/u);
    if (name !== 'sign')
      assert.match(condition, /github\.sha == inputs\.expected_sha/u);
  }
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  // One job without credentials may also read how the checks of main ended.
  assert.equal(workflow.match(/permissions:/gu).length, 2);
  assert.match(
    jobs.checks,
    /^ {4}permissions:\n {6}actions: read\n {6}contents: read\n {4}steps:$/mu
  );
  assert.doesNotMatch(workflow, /: write|continue-on-error/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
});

test('every checkout takes the commit of the run, from this repository', () => {
  const checkouts = workflow
    .split('\n      - ')
    .filter((step) => step.includes('actions/checkout@'));
  assert.equal(checkouts.length, 4);
  for (const step of checkouts) {
    const [, given] = step.split('\n        with:\n');
    assert.deepEqual(
      given.match(/^ {10}[\w-]+(?=:)/gmu).map((name) => name.trim()),
      ['persist-credentials', 'sparse-checkout']
    );
  }
});

test('credentials reach one step of a job that runs no dependency code', () => {
  for (const job of [build, jobs.test, jobs.checks])
    assert.doesNotMatch(job, /secrets|vars\.|environment:/u);
  assert.equal(workflow.match(/github\.token/gu).length, 1);
  assert.match(jobs.checks, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const steps = sign.split('\n      - ');
  const privileged = steps.filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.match(
    privileged[0],
    /\n {8}run: node scripts\/lumen-release\/sign\.mjs$/u
  );
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: node scripts/lumen-release/sign.mjs',
    `        run: ${SEAL}`,
  ]);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});

test('signing waits for the build, every test and the checks of main', async () => {
  const needed = ['build', 'test', 'checks'];
  assert.deepEqual(
    sign.match(/^ {4}needs: \[(.+)\]$/mu)[1].split(', '),
    needed
  );
  const [, condition] = sign.match(/^ {4}if: (.+)$/mu);
  const signs = (results) => {
    const needs = {};
    for (const name of needed)
      needs[name] = { result: results[name] ?? 'success' };
    const github = { repository: 'tutur3u/platform', ref: 'refs/heads/main' };
    github.event_name = 'workflow_dispatch';
    return condition.split(' && ').every((part) => {
      const [, path, value] = /^([\w.]+) == '([^']+)'$/u.exec(part);
      const given = path
        .split('.')
        .reduce((found, name) => found[name], { github, needs });
      return given === value;
    });
  };
  assert.ok(signs({}));
  for (const name of needed)
    for (const result of ['failure', 'cancelled', 'skipped'])
      assert.ok(!signs({ [name]: result }), `${name} ${result}`);
  assert.match(
    jobs.checks,
    /\n {8}run: node scripts\/lumen-release\/main-checks\.mjs\n/u
  );
  for (const job of [build, jobs.test, jobs.checks])
    assert.doesNotMatch(job, /^ {4}needs:/mu);
  // The names that publishing asks for are the ones of the jobs.
  const names = Object.values(jobs).flatMap((job) => {
    const name = job.match(/^ {4}name: (.+)$/mu)[1];
    const parts = job.match(/^ {8}part: \[(.+)\]$/mu)?.[1].split(', ');
    return (
      parts?.map((part) => name.replace('${{ matrix.part }}', part)) ?? name
    );
  });
  assert.deepEqual(names.toSorted(), JOBS[MAC].toSorted());
  for (const path of CHECKS)
    await readFile(new URL(`../../${path}`, import.meta.url));
  // Publishing compares the digest of this one file, stored as it is.
  assert.match(
    sign,
    / {10}path: \$\{\{ runner\.temp \}\}\/lumen-release\/SHA256SUMS\n {10}if-no-files-found: error\n {10}archive: false\n/u
  );
  // The programs and the app that are signed are the ones of the build job.
  for (const name of ['sha256', 'sums'])
    assert.match(
      build,
      new RegExp(
        `^ {6}${name}: \\$\\{\\{ steps\\.\\w+\\.outputs\\.${name} \\}\\}$`,
        'mu'
      )
    );
  assert.match(
    sign,
    /LUMEN_BUNDLE_SHA256: \$\{\{ needs\.build\.outputs\.sha256 \}\}/u
  );
  assert.match(
    sign,
    /LUMEN_STANDALONE_SUMS: \$\{\{ needs\.build\.outputs\.sums \}\}/u
  );
});

test('Linux runs every type check and test, and the build tries the finished app', async () => {
  const { scripts } = JSON.parse(
    await readFile(
      new URL('../../apps/lumen/app/package.json', import.meta.url),
      'utf8'
    )
  );
  assert.equal(scripts.verify, 'bun run typecheck && bun run test');
  assert.match(jobs.test, /^ {8}part: \[1, 2, 3, 4\]$/mu);
  assert.doesNotMatch(jobs.test, /exclude:/u);
  assert.match(jobs.test, /^ {4}runs-on: ubuntu-latest$/mu);
  for (const job of [build, sign])
    assert.match(job, /^ {4}runs-on: \$\{\{ inputs\.runner \}\}$/mu);
  // Bun is fetched and checked as in the release that is built on Linux.
  const linux = await readFile(
    new URL(
      '../../.github/workflows/lumen-linux-release.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const fetch = jobs.test
    .split('\n      - ')
    .find((step) => step.startsWith('name: Fetch the pinned Bun\n'));
  assert.match(fetch, /bun-linux-x64\.zip/u);
  assert.ok(linux.split('\n  test:\n')[1].includes(`\n      - ${fetch}\n`));
  assert.ok(
    jobs.test.endsWith(
      [
        '          bun install --frozen-lockfile --ignore-scripts',
        '          if [ "$PART" = 1 ]; then',
        '            bun run typecheck',
        '          fi',
        '          node "$GITHUB_WORKSPACE/scripts/lumen-release/linux-release.mjs" test "$PART"',
        '',
        '',
      ].join('\n')
    )
  );
  assert.match(build, /python3 -I release\/smoke\.py /u);
});

test('the build runs every test that Linux leaves out and a Mac does not', async () => {
  const steps = build.split('\n      - ');
  const step = steps.at(-1).trimEnd();
  // Nothing is uploaded after tests have run, so they cannot change it.
  assert.ok(steps.at(-2).startsWith('uses: actions/upload-artifact@'));
  assert.doesNotMatch(step, /\n {8}if:/u);
  const folder = new URL('../../apps/lumen/app/test/', import.meta.url);
  const tests = new Map();
  for (const name of await readdir(folder, { recursive: true }))
    if (/\.test\.tsx?$/u.test(name))
      tests.set(name, await readFile(new URL(name, folder), 'utf8'));
  /** The files that have a test or a group of this name. */
  const having = (name) =>
    [...tests.keys()].filter((file) =>
      tests.get(file).includes(`'${name.split(' > ')[0]}'`)
    );
  const needed = [...ALLOWED_SKIPS.linux];
  for (const name of ALLOWED_SKIPS.mac) {
    assert.ok(needed.includes(name), name);
    needed.splice(needed.indexOf(name), 1);
  }
  const leftOut = new Set(
    needed.map((name) => {
      assert.equal(having(name).length, 1, name);
      return having(name)[0];
    })
  );
  assert.deepEqual(Object.keys(MAC_TESTS), [
    'linuxLeavesOut',
    'onBothSystems',
    'leftOut',
    'desktop',
  ]);
  assert.deepEqual(MAC_TESTS.linuxLeavesOut, [...leftOut].sort());
  // Processes, links and pipes are not the same on both systems.
  assert.ok(MAC_TESTS.onBothSystems.length > 0);
  for (const name of MAC_TESTS.onBothSystems) {
    assert.ok(tests.has(name), name);
    assert.ok(!leftOut.has(name), name);
  }
  // A Mac without Chrome, say, would leave out more than the listed one.
  const files = [...MAC_TESTS.linuxLeavesOut, ...MAC_TESTS.onBothSystems];
  assert.deepEqual(
    MAC_TESTS.leftOut,
    ALLOWED_SKIPS.mac.filter((name) =>
      having(name).some((file) => files.includes(file))
    )
  );
  assert.equal(
    step,
    [
      'name: Run the tests that need a Mac',
      '        run: |',
      '          set -euo pipefail',
      '          node "$GITHUB_WORKSPACE/scripts/lumen-release/linux-release.mjs" desktop',
      '          node "$GITHUB_WORKSPACE/scripts/lumen-release/linux-release.mjs" mac',
    ].join('\n')
  );
  // They find the program where the app is put together from it.
  assert.match(build, /\n {10}cp "[^"]+\/lumen-darwin-arm64" desktop\/\n/u);
});

const lumen = 'apps/lumen/app';
const root = fileURLToPath(new URL('../../', import.meta.url));

test('Linux leaves out exactly the desktop tests that need a Mac and do not skip themselves', async () => {
  const need = [];
  for (const file of await desktopTests(join(root, lumen), 'darwin')) {
    const text = await readFile(file, 'utf8');
    const packs =
      text.includes("'/usr/bin/ditto'") && !text.includes('process.platform');
    if (text.includes('lumen-darwin-arm64') || packs) need.push(basename(file));
  }
  assert.deepEqual(MAC_TESTS.desktop, need);
});

const engine = readWorkflow('desktop-engine-check.yaml', { raw: true });
const verifier = await readFile(
  join(root, lumen, 'release/service-check/check.py'),
  'utf8'
);
const serviceTest = 'release/service.test.ts';
const invocation = '    service_tests(binary, manifest, digest, record)';
const verdict = "    passed(result, 'service', files)";
const finalBytes =
  "    require(hashlib.sha256(binary.read_bytes()).hexdigest() == digest and json.loads(manifest.read_text()) == record, 'final bytes')";

// The native service is built separately from standalone Lumen. Its only
// distributable input must come from the job that tested the compiled bytes.
function serviceTests(definition, script) {
  const { steps } = definition.jobs.unsigned;
  const upload = steps.at(-1);
  const verify = steps.at(-2);
  assert.equal(verify['working-directory'], lumen);
  assert.equal(verify.if, undefined);
  assert.equal(verify['continue-on-error'], undefined);
  assert.ok(verify.run.startsWith('set -euo pipefail\n'));
  assert.ok(
    verify.run.trimEnd().endsWith(' python3 release/service-check/check.py')
  );
  assert.match(upload.uses, /^actions\/upload-artifact@/u);
  assert.equal(upload.if, undefined, 'upload must require success');
  assert.deepEqual(upload.with.path.trim().split('\n'), [
    `${lumen}/dist/service/lumen-darwin-arm64`,
    `${lumen}/dist/service/lumen-darwin-arm64.json`,
  ]);
  // Match whole lines at function scope so a conditional call cannot count.
  const [beforeMain, main] = script.split('\ndef main():\n');
  const lines = main.split('\n');
  const compile = lines.indexOf(
    "    require(run([BUN, 'release/service.ts', NAME], LUMEN_OFFLINE='1').returncode == 0, 'compile')"
  );
  const check = lines.indexOf(invocation);
  assert.ok(check >= 0, 'missing service test');
  assert.ok(compile >= 0 && compile < check);
  assert.ok(main.trimEnd().endsWith("if __name__ == '__main__':\n    main()"));

  const helper = beforeMain
    .split('\ndef service_tests(binary, manifest, digest, record):\n')[1]
    .trimEnd()
    .split('\n');
  assert.deepEqual(helper.slice(0, 5), [
    `    files = ['${serviceTest}']`,
    '    try:',
    "        result = run([BUN, 'test', str(ROOT / files[0])], TEMP, LUMEN_OFFLINE='1')",
    '    except subprocess.TimeoutExpired as error:',
    "        result = subprocess.CompletedProcess([], None, (error.stdout or b'').decode(errors='replace'))",
  ]);
  assert.equal(helper.at(-1), verdict, 'missing service verdict');
  assert.equal(helper.at(-2), finalBytes, 'missing final byte check');
  return [`${lumen}/${serviceTest}`];
}

test('the compiled service check covers the release test', () => {
  assert.deepEqual(serviceTests(engine, verifier), [`${lumen}/${serviceTest}`]);
});

for (const [line, reason] of [
  [invocation, /missing service test/u],
  [verdict, /missing service verdict/u],
  [finalBytes, /missing final byte check/u],
]) {
  test(`removing ${line.trim()} breaks release coverage`, () => {
    const changed = verifier.replace(line, '');
    assert.notEqual(changed, verifier);
    assert.throws(() => serviceTests(engine, changed), reason);
  });
}

test('uploading after a failed service check breaks release coverage', () => {
  const changed = structuredClone(engine);
  changed.jobs.unsigned.steps.at(-1).if = 'always()';
  assert.throws(
    () => serviceTests(changed, verifier),
    /upload must require success/u
  );
});

test('no test of Lumen lies where no release would find it', async () => {
  const files = execFileSync('git', ['ls-files', '-z', 'apps/lumen'], {
    cwd: root,
    encoding: 'utf8',
  });
  // Bun discovers the ordinary suite under test/. Inventory both release paths.
  const others = files
    .split('\0')
    .filter((name) => /(?:^|[/._])(?:test|spec)s?\.\w+$/u.test(name))
    .filter((name) => !name.startsWith(`${lumen}/test/`));
  const found = await desktopTests(join(root, lumen), 'darwin');
  assert.deepEqual(
    others.sort(),
    [
      ...found.map((file) => `${lumen}/desktop/${basename(file)}`),
      ...serviceTests(engine, verifier),
    ].sort()
  );
});
