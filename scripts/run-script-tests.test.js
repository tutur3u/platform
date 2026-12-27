const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const {
  discoverScriptTests,
  main,
  planScriptShards,
  runScriptTests,
  scriptTestConcurrency,
} = require('./run-script-tests.js');

test('the root Node job owns the app suites that register with Node', () => {
  const files = discoverScriptTests();
  for (const file of [
    'apps/database/scripts/supabase-wrapper-contract.test.mjs',
    'apps/hive/maintenance/prepare-tunnel.test.mjs',
    'apps/hive/maintenance/worker.test.mjs',
    'apps/admin/cloudflare/server-artifact.test.mjs',
  ]) {
    assert.equal(files.filter((entry) => entry === file).length, 1);
  }
});

function createFixture(t) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'script tests '));
  t.after(() => fs.rmSync(repoRoot, { force: true, recursive: true }));
  return repoRoot;
}

function write(repoRoot, relativePath, contents = '') {
  const filePath = path.join(repoRoot, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

test('discovers recursive JS and MJS tests in deterministic order', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/z.test.mjs');
  write(repoRoot, 'scripts/nested/a.test.js');
  write(repoRoot, 'scripts/not-a-test.js');

  assert.deepEqual(discoverScriptTests({ repoRoot, supplementalPaths: [] }), [
    'scripts/nested/a.test.js',
    'scripts/z.test.mjs',
  ]);
});

test('only the staged Canary builder owns its template tests', (t) => {
  const repoRoot = createFixture(t);
  write(
    repoRoot,
    'scripts/desktop-canary/template/desktop-canary/news.test.mjs'
  );
  write(repoRoot, 'scripts/desktop-canary/prepare.test.mjs');
  write(repoRoot, 'scripts/other/template/news.test.mjs');
  assert.deepEqual(discoverScriptTests({ repoRoot, supplementalPaths: [] }), [
    'scripts/desktop-canary/prepare.test.mjs',
    'scripts/other/template/news.test.mjs',
  ]);
});

test('applies explicit directory exclusions', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/kept.test.js');
  write(repoRoot, 'scripts/fixtures/ignored.test.js');
  write(repoRoot, 'scripts/generated/ignored.test.mjs');
  write(repoRoot, 'scripts/node_modules/package/ignored.test.js');

  assert.deepEqual(discoverScriptTests({ repoRoot, supplementalPaths: [] }), [
    'scripts/kept.test.js',
  ]);
});

test('includes supplemental files and roots without duplicates', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/main.test.js');
  write(repoRoot, 'outside/action.test.js');
  write(repoRoot, 'outside/nested/database.test.mjs');

  assert.deepEqual(
    discoverScriptTests({
      repoRoot,
      supplementalPaths: [
        'outside',
        'outside/action.test.js',
        'scripts/main.test.js',
      ],
    }),
    [
      'outside/action.test.js',
      'outside/nested/database.test.mjs',
      'scripts/main.test.js',
    ]
  );
});

test('fails with the configured path when a root is missing', (t) => {
  const repoRoot = createFixture(t);

  assert.throws(
    () =>
      discoverScriptTests({
        repoRoot,
        roots: ['missing-root'],
        supplementalPaths: [],
      }),
    /missing-root/
  );
});

test('fails observably when configured roots discover no tests', (t) => {
  const repoRoot = createFixture(t);
  fs.mkdirSync(path.join(repoRoot, 'empty'));

  assert.throws(
    () =>
      discoverScriptTests({
        repoRoot,
        roots: ['empty'],
        supplementalPaths: [],
      }),
    /zero files.*empty/
  );
});

test('list mode reports a positive count and sorted paths', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/b.test.js');
  write(repoRoot, 'scripts/a.test.mjs');
  const output = [];
  const originalLog = console.log;
  console.log = (line) => output.push(line);
  t.after(() => {
    console.log = originalLog;
  });

  const exitCode = runScriptTests({
    listOnly: true,
    repoRoot,
    supplementalPaths: [],
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(output, [
    'Discovered 2 script test files.',
    'scripts/a.test.mjs',
    'scripts/b.test.js',
  ]);
});

test('passes spaced paths as arguments and propagates the child exit code', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/space name.test.js');
  let invocation;

  const exitCode = runScriptTests({
    repoRoot,
    spawnImpl(command, args, options) {
      invocation = { args, command, options };
      return { status: 7 };
    },
    supplementalPaths: [],
  });

  assert.equal(exitCode, 7);
  assert.equal(invocation.command, process.execPath);
  assert.deepEqual(invocation.args, [
    '--experimental-strip-types',
    '--test',
    `--test-concurrency=${scriptTestConcurrency()}`,
    'scripts/space name.test.js',
  ]);
  assert.equal(invocation.options.cwd, repoRoot);
  assert.equal(invocation.options.stdio, 'inherit');
});

test('runs timing-sensitive files serially and preserves failure from either group', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/ordinary.test.js');
  write(repoRoot, 'scripts/check-cli-options.test.js');
  write(repoRoot, 'scripts/ci/cf-worker-settings-cli.test.mjs');
  write(repoRoot, 'scripts/ci/meet-build-metadata.test.js');
  const invocations = [];

  const exitCode = runScriptTests({
    repoRoot,
    supplementalPaths: [],
    spawnImpl(_command, args) {
      invocations.push(args);
      return { status: invocations.length === 1 ? 3 : 0 };
    },
  });

  assert.equal(exitCode, 3);
  assert.equal(invocations.length, 2);
  assert.deepEqual(invocations[0], [
    '--experimental-strip-types',
    '--test',
    '--test-concurrency=1',
    'scripts/check-cli-options.test.js',
    'scripts/ci/cf-worker-settings-cli.test.mjs',
    'scripts/ci/meet-build-metadata.test.js',
  ]);
  assert.deepEqual(invocations[1].slice(3), ['scripts/ordinary.test.js']);
});

test('new tests are discovered without changing runner configuration', (t) => {
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/existing.test.js');
  assert.deepEqual(discoverScriptTests({ repoRoot, supplementalPaths: [] }), [
    'scripts/existing.test.js',
  ]);

  write(repoRoot, 'scripts/newly-added.test.mjs');
  assert.deepEqual(discoverScriptTests({ repoRoot, supplementalPaths: [] }), [
    'scripts/existing.test.js',
    'scripts/newly-added.test.mjs',
  ]);
});

test('missing-root subprocesses exit nonzero and name the root', (t) => {
  const repoRoot = createFixture(t);
  const runnerPath = path.join(__dirname, 'run-script-tests.js');
  const source = `require(${JSON.stringify(runnerPath)}).runScriptTests({ repoRoot: ${JSON.stringify(repoRoot)}, roots: ['missing-child-root'], supplementalPaths: [] })`;

  const result = spawnSync(process.execPath, ['-e', source], {
    encoding: 'utf8',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing-child-root/);
});

test('hosted shards execute the canonical discovery exactly once, independent of input order', (t) => {
  const all = discoverScriptTests();
  const plan = planScriptShards(all);
  assert.deepEqual(plan, planScriptShards([...all].reverse()));
  assert.equal(plan.length, 4);
  const outputPath = path.join(createFixture(t), 'receipts');
  const serial = new Set();
  runScriptTests({
    hasRuby: () => true,
    spawnImpl(_command, args) {
      if (serial.size === 0) {
        assert.equal(args[2], '--test-concurrency=1');
        for (const file of args.slice(3)) serial.add(file);
      }
      return { status: 0 };
    },
  });
  assert.ok(serial.has('scripts/ci/production-publication-policy.test.js'));
  const executed = [];
  for (const [shard, expected] of plan.entries()) {
    const selected = [];
    const code = runScriptTests({
      hasRuby: () => true,
      shard,
      outputPath,
      spawnImpl(_command, args) {
        const files = args.slice(3);
        if (files.some((file) => serial.has(file))) {
          assert.equal(selected.length, 0);
          assert.equal(args[2], '--test-concurrency=1');
          assert.ok(files.every((file) => serial.has(file)));
        }
        selected.push(...files);
        return { status: 0 };
      },
    });
    assert.equal(code, 0);
    assert.ok(selected.length);
    assert.deepEqual(selected.sort(), [...expected].sort());
    executed.push(...selected);
  }
  assert.deepEqual(executed.sort(), [...all].sort());
  const receipts = fs.readFileSync(outputPath, 'utf8').trim().split('\n');
  assert.equal(receipts.length, 4);
  const digest = receipts[0].split('-')[1];
  assert.match(digest, /^[a-f0-9]{64}$/u);
  assert.deepEqual(
    receipts,
    [0, 1, 2, 3].map((n) => `shard${n}=${n}-${digest}`)
  );
});

test('only the runner writes to the enclosing step output', (t) => {
  const repoRoot = createFixture(t);
  const outputPath = path.join(repoRoot, 'step output');
  const runner = path.join(__dirname, 'run-script-tests.js');
  const env = { ...process.env, GITHUB_OUTPUT: outputPath };
  delete env.NODE_TEST_CONTEXT;
  write(
    repoRoot,
    'scripts/fixture.test.js',
    `if (process.env.GITHUB_OUTPUT) {
      require('node:fs').appendFileSync(process.env.GITHUB_OUTPUT, 'fixture=unexpected\\n');
    }`
  );
  const source = `process.exitCode = require(${JSON.stringify(runner)}).runScriptTests({
    repoRoot: process.cwd(), supplementalPaths: [], shard: 0,
    outputPath: process.env.GITHUB_OUTPUT
  })`;
  const result = spawnSync(process.execPath, ['-e', source], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(
    fs.readFileSync(outputPath, 'utf8'),
    /^shard0=0-[a-f0-9]{64}\n$/u
  );
});

test('invalid, empty, failed and interrupted shards cannot report success', (t) => {
  for (const value of ['', '-1', '4', '1/4', '01', '0x1', '1.5']) {
    assert.throws(
      () => main([`--shard=${value}`, '--list']),
      /Unknown argument/
    );
  }
  assert.throws(() => main(['--shard=0', '--shard=1']), /Unknown argument/);
  const repoRoot = createFixture(t);
  write(repoRoot, 'scripts/one.test.js');
  const outputPath = path.join(repoRoot, 'receipt');
  const options = { repoRoot, supplementalPaths: [], outputPath };
  assert.throws(() => runScriptTests({ ...options, shard: 1 }), /empty/);
  for (const status of [null, 7]) {
    assert.equal(
      runScriptTests({
        ...options,
        shard: 0,
        spawnImpl: () => ({ status }),
      }),
      status ?? 1
    );
  }
  assert.equal(fs.existsSync(outputPath), false);
});

test('scriptTestConcurrency respects valid SCRIPT_TEST_CONCURRENCY overrides', () => {
  assert.equal(scriptTestConcurrency({ SCRIPT_TEST_CONCURRENCY: '3' }), 3);
  assert.equal(
    scriptTestConcurrency({ SCRIPT_TEST_CONCURRENCY: 'invalid' }),
    Math.max(1, Math.min(8, os.availableParallelism()))
  );
});
