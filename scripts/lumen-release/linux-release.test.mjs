import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { SUITE } from './suite.mjs';

const pins = JSON.parse(
  await readFile(new URL('runtimes.json', import.meta.url), 'utf8')
);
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
/** The whole text of every command of a job, in order. */
const commands = (job) =>
  [...job.matchAll(/^( +)(?:- )?run: (?:\|\n((?:\1 .*\n|\n)+)|(.*)\n)/gmu)].map(
    ([, , lines, line]) => line ?? lines.trimEnd().replaceAll(/^ {10}/gmu, '')
  );
const RUN = 'node scripts/lumen-release/linux-release.mjs';
const RUN_FROM_ELSEWHERE =
  'node "$GITHUB_WORKSPACE/scripts/lumen-release/linux-release.mjs"';
const CURL =
  "curl -qfsSL --proto '=https' --proto-redir '=https' --retry 3 --max-time 300 -o";
const FETCH_BUN = [
  `${CURL} bun.zip \\`,
  `  https://github.com/oven-sh/bun/releases/download/bun-v${pins.bun}/bun-linux-x64.zip`,
  `echo '${pins.compiler}  bun.zip' | sha256sum -c -`,
  'unzip -q bun.zip',
  'echo "$RUNNER_TEMP/bun-linux-x64" >> "$GITHUB_PATH"',
];
const script = (...lines) => ['set -euo pipefail', ...lines].join('\n');

const mac = await read('.github/workflows/lumen-release.yaml');
const ELECTRON = {
  address: mac.match(/electron\/releases\/download\/(\S+)/u)[1],
  sha256: mac.match(/([0-9a-f]{64}) {2}electron\.zip/u)[1],
};

test('the pins are the ones of the release on Macs and of the build', async () => {
  assert.ok(
    mac.includes(`${pins.files['bun-darwin-aarch64'].archive}  bun.zip`)
  );
  assert.ok(mac.includes(`test "$(bun --version)" = ${pins.bun}\n`));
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

test('every job runs exactly its commands, and none can be passed over', () => {
  assert.deepEqual(commands(jobs.build), [
    `${RUN} start`,
    script(
      'cd "$RUNNER_TEMP"',
      ...FETCH_BUN,
      `${RUN_FROM_ELSEWHERE} place "$BUN_INSTALL_CACHE_DIR" "$RUNNER_TEMP/runtimes"`
    ),
    script(
      `test "$(bun --version)" = ${pins.bun}`,
      'bun install --frozen-lockfile --ignore-scripts',
      'bun release/build.ts',
      `${RUN_FROM_ELSEWHERE} check "$BUN_INSTALL_CACHE_DIR" .`,
      'version=$(node -p "require(\'./package.json\').version")',
      'mv "dist/v$version" "$RUNNER_TEMP/lumen-unsigned-standalone"',
      'python3 -I release/smoke.py "$RUNNER_TEMP/lumen-unsigned-standalone/lumen-linux-x64" "$version"'
    ),
    `${RUN} report "$RUNNER_TEMP/lumen-unsigned-standalone"`,
  ]);
  assert.deepEqual(commands(jobs.test), [
    script(...FETCH_BUN),
    script(
      `test "$(bun --version)" = ${pins.bun}`,
      'bun install --frozen-lockfile --ignore-scripts',
      'if [ "$PART" = 1 ]; then',
      '  bun run typecheck',
      `  ${RUN_FROM_ELSEWHERE} desktop`,
      'fi',
      `${RUN_FROM_ELSEWHERE} test "$PART"`
    ),
  ]);
  const electron = '$RUNNER_TEMP/electron';
  const unsigned = '$RUNNER_TEMP/lumen-unsigned-standalone';
  assert.deepEqual(commands(jobs.sign), [
    `${RUN} accept "${unsigned}"`,
    script(
      `${CURL} "${electron}.zip" \\`,
      `  https://github.com/electron/electron/releases/download/${ELECTRON.address}`,
      `echo "${ELECTRON.sha256}  ${electron}.zip" | shasum -a 256 -c -`,
      `mkdir "${electron}"`,
      `ditto -x -k "${electron}.zip" "${electron}"`,
      `chmod 755 "${unsigned}/lumen-darwin-arm64"`,
      `node apps/lumen/app/release/package-mac.mjs "${electron}/Electron.app" \\`,
      `  "${unsigned}/lumen-darwin-arm64" "$RUNNER_TEMP/Lumen.app"`,
      'node scripts/lumen-release/bundle.mjs "$RUNNER_TEMP/Lumen.app" "$RUNNER_TEMP/lumen-unsigned-macos"'
    ),
    'node scripts/lumen-release/sign.mjs',
    'node scripts/lumen-release/seal.mjs seal "$RUNNER_TEMP/lumen-release" "$GITHUB_SHA" "$RUNNER_TEMP/lumen-sealed"',
  ]);
  assert.equal(
    workflow.match(/^ +(?:- )?run:/gmu).length,
    Object.values(jobs).flatMap(commands).length + 1 // and the defaults of `test`
  );
  assert.doesNotMatch(workflow, /shell:|continue-on-error/u);
  for (const job of Object.values(jobs))
    for (const step of steps(job)) assert.doesNotMatch(step, /^ *if:/mu);
});

test('each check gets what it compares', () => {
  const step = (job, text) => {
    const found = steps(job).filter((item) => item.includes(text));
    assert.equal(found.length, 1, text);
    return found[0];
  };
  const env = (item) =>
    item.match(/^ {10}[A-Z_0-9]+: .+$/gmu)?.map((line) => line.trim());
  const receipt = 'LUMEN_RECEIPT: ${{ inputs.receipt }}';
  assert.deepEqual(env(step(jobs.build, `${RUN} start`)), [
    'LUMEN_EXPECTED_SHA: ${{ inputs.expected_sha }}',
    receipt,
  ]);
  const report = step(jobs.build, `${RUN} report`);
  assert.deepEqual(env(report), [receipt]);
  assert.match(report, /^ {8}id: programs$/mu);
  assert.match(
    jobs.build,
    /^ {6}sums: \$\{\{ steps\.programs\.outputs\.sums \}\}$/mu
  );
  assert.deepEqual(env(step(jobs.sign, `${RUN} accept`)), [
    receipt,
    'LUMEN_STANDALONE_SUMS: ${{ needs.build.outputs.sums }}',
    'LUMEN_VERSION: ${{ needs.build.outputs.version }}',
  ]);
  assert.match(step(jobs.sign, 'package-mac.mjs'), /^ {8}id: bundle$/mu);
  assert.match(
    step(jobs.sign, 'sign.mjs'),
    /LUMEN_BUNDLE_SHA256: \$\{\{ steps\.bundle\.outputs\.sha256 \}\}\n {10}LUMEN_STANDALONE_SUMS: \$\{\{ needs\.build\.outputs\.sums \}\}\n/u
  );
  assert.match(jobs.test, /^ {10}PART: \$\{\{ matrix\.part \}\}$/mu);
});

test('every checkout takes the commit of the run, from this repository', () => {
  const checkouts = workflow
    .split('\n      - ')
    .filter((step) => step.includes('actions/checkout@'));
  assert.equal(checkouts.length, 3);
  for (const step of checkouts) {
    const [, given] = step.split('\n        with:\n');
    const names = given
      .match(/^ {10}[\w-]+(?=:)/gmu)
      .map((name) => name.trim())
      .filter((name) => name !== 'sparse-checkout');
    assert.deepEqual(names, ['persist-credentials']);
  }
});

test('credentials reach one step of a job that runs no dependency code and no built program', () => {
  for (const job of [jobs.build, jobs.test])
    assert.doesNotMatch(job, /secrets|vars\.|environment:/u);
  assert.match(jobs.sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = steps(jobs.sign).filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  // Not for the whole job or workflow either: this step has all of them.
  assert.equal(
    workflow.match(/\bsecrets\b/gu).length,
    privileged[0].match(/\{\{ secrets\.\w+ \}\}/gu).length
  );
  assert.match(
    privileged[0],
    /\n {8}run: node scripts\/lumen-release\/sign\.mjs$/u
  );
  assert.doesNotMatch(jobs.sign, /\b(?:bun|npm|npx|smoke\.py|python3) /u);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});

test('the four parts are the whole of the types and tests', async () => {
  const { scripts } = JSON.parse(await read('apps/lumen/app/package.json'));
  assert.equal(scripts.verify, 'bun run typecheck && bun run test');
  assert.equal(scripts.test, 'bun test --timeout 60000 ./test');
  assert.match(jobs.test, /^ {8}part: \[1, 2, 3, 4\]$/mu);
  assert.doesNotMatch(jobs.test, /exclude:|fail-fast/u);
  assert.deepEqual(SUITE, scripts.test.split(' ').slice(1));
  // Both releases find the desktop tests by themselves. Those that start the
  // Mac program run on our own Mac before it writes a receipt.
  for (const text of [workflow, mac]) {
    assert.equal(text.split(`${RUN_FROM_ELSEWHERE} desktop\n`).length, 2);
    assert.doesNotMatch(text, /node --test/u);
  }
});
