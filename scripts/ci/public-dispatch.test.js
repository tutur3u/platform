const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  exactSha,
  appName,
  testCounts,
  command,
  sha256,
} = require('./public-ci');
const { collect, contract, emittedWorker } = require('./public-build');
const { plan } = require('./public-test-shard');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const workflows = ['public-merged-main-tests', 'public-build-artifact'];
const source = 'a'.repeat(40),
  control = 'b'.repeat(40),
  main = 'c'.repeat(40);
function workflow(name) {
  return fs.readFileSync(
    path.join(__dirname, '../../.github/workflows', name + '.yaml'),
    'utf8'
  );
}
function admission(name, overrides = {}) {
  const script = workflow(name).match(
    /\/\/ admission:start\n([\s\S]*?)\/\/ admission:end/
  )[1];
  const output = {};
  let calls = 0;
  const run = new AsyncFunction('github', 'context', 'core', 'process', script);
  return {
    output,
    calls: () => calls,
    run: () =>
      run(
        {
          rest: {
            repos: {
              getBranch: async () => {
                calls++;
                return { data: { commit: { sha: main } } };
              },
              compareCommitsWithBasehead: async ({ basehead }) => {
                calls++;
                const ref = basehead.split('...')[0];
                assert.equal(basehead.split('...')[1], main);
                return {
                  data: {
                    status: overrides.status || 'ahead',
                    merge_base_commit: { sha: overrides.mergeBase || ref },
                  },
                };
              },
            },
          },
        },
        overrides.context || {
          repo: { owner: 'tutur3u', repo: 'platform' },
          ref: 'refs/heads/main',
          sha: source,
        },
        {
          setOutput: (key, value) => {
            output[key] = value;
          },
        },
        { env: { REQUEST_SHA: source, CONTROL_SHA: control, ...overrides.env } }
      ),
  };
}
for (const name of workflows) {
  test(`${name}: rejects a different merged source before ancestry reads`, async () => {
    const f = admission(name, { env: { REQUEST_SHA: 'e'.repeat(40) } });
    await assert.rejects(f.run(), /PUBLIC_DISPATCH_SOURCE_IDENTITY/);
    assert.equal(f.calls(), 0);
    assert.deepEqual(f.output, {});
  });
  test(`${name}: exact immutable merged-main source and control are admitted`, async () => {
    const f = admission(name, {
      env: name === 'public-build-artifact' ? { REQUEST_APP: 'meet' } : {},
    });
    await f.run();
    assert.deepEqual(f.output, { sha: source, main });
    assert.equal(f.calls(), 3);
  });
  for (const value of [
    '',
    'main',
    '../main',
    source + '\n',
    'A'.repeat(40),
    '${{ secrets.X }}',
    ';echo fixture',
  ]) {
    test(`${name}: malformed SHA ${JSON.stringify(value)} fails before API or checkout`, async () => {
      const f = admission(name, { env: { REQUEST_SHA: value } });
      await assert.rejects(f.run());
      assert.equal(f.calls(), 0);
      assert.deepEqual(f.output, {});
    });
  }
  for (const overrides of [
    { status: 'behind' },
    { status: 'diverged' },
    { mergeBase: 'd'.repeat(40) },
    { env: { REQUEST_APP: 'meet;echo fixture' } },
    { env: { CONTROL_SHA: 'main' } },
    {
      context: {
        repo: { owner: 'fixture', repo: 'fork' },
        ref: 'refs/heads/main',
      },
    },
    {
      context: {
        repo: { owner: 'tutur3u', repo: 'platform' },
        ref: 'refs/heads/fixture',
      },
    },
  ])
    test(`${name}: rejects unmerged, fork, ref or app injection ${JSON.stringify(overrides)}`, async () => {
      const f = admission(name, overrides);
      await assert.rejects(f.run());
      assert.deepEqual(f.output, {});
    });
  test(`${name}: public dispatch has pinned read-only actions and no secret/provider execution`, () => {
    const text = workflow(name);
    assert.match(text, /permissions:\n  contents: read/);
    assert.ok(
      !/secrets[.:]|secrets: inherit|pull_request_target|environment:|self-hosted/.test(
        text
      )
    );
    for (const match of text.matchAll(/uses: ([^\n ]+)/g))
      assert.match(match[1], /^[\w/-]+@[a-f0-9]{40}$/);
    assert.ok(
      text.indexOf('// admission:start') <
        text.indexOf('uses: actions/checkout@')
    );
    assert.match(text, /ref: \$\{\{ github\.sha \}\}/);
    assert.doesNotMatch(text, /ref: \$\{\{ needs\.admit\.outputs\.sha \}\}/);
    assert.match(text, /ref: \$\{\{ github.workflow_sha \}\}/);
    assert.ok(!/run:.*\$\{\{ inputs\./.test(text));
    assert.match(text, /cancel-in-progress: false/);
    assert.match(text, /if: always\(\)/);
  });
}
test('choice helpers reject SHA/ref/app injection and exact SHA terminators', () => {
  assert.equal(exactSha(source), source);
  for (const value of ['main', source + '\n', ';echo fixture', null])
    assert.throws(() => exactSha(value));
  for (const value of ['../web', 'web;echo fixture', 'WEB', 'meet-realtime'])
    assert.throws(() => appName(value));
  for (const app of ['finance', 'web'])
    assert.throws(() => contract(app), /supports only the Meet Worker pair/);
  assert.equal(contract('meet').deployAcceptance, false);
});
test('test accounting never treats zero, skipped or failing execution as clean', () => {
  assert.deepEqual(testCounts('# tests 0\n# skipped 0\n# fail 0'), {
    tests: 0,
    skipped: 0,
    failed: 0,
  });
  assert.deepEqual(
    testCounts(
      'Tests 12 passed | 2 skipped (14)\n# tests 3\n# fail 1\n# skipped 0'
    ),
    { tests: 15, skipped: 2, failed: 1 }
  );
});
test('unsupported shard kinds and indices fail closed', () => {
  for (const index of [-1, 6, NaN]) assert.throws(() => plan('unit', index));
  assert.throws(() => plan('deploy', 0));
});
test('artifact boundary includes hidden output files but refuses source, dependencies, env files and symlink escape', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-artifact-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  fs.mkdirSync(path.join(root, base), { recursive: true });
  fs.writeFileSync(path.join(root, base, '.required'), 'emitted fixture');
  const files = collect(root, base);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, base + '/.required');
  assert.equal(files[0].bytes, 15);
  assert.match(files[0].sha256, /^[a-f0-9]{64}$/);
  for (const prefix of [
    'apps/web/.next',
    'apps/meet/src',
    'apps/meet/dist/../../private',
  ])
    assert.throws(() => collect(root, prefix));
  for (const name of ['.env', '.env.production', 'node_modules', 'bad\nfile']) {
    const file = path.join(root, base, name);
    fs.writeFileSync(file, 'fixture');
    assert.throws(() => collect(root, base));
    fs.unlinkSync(file);
  }
  fs.symlinkSync(path.join(root, 'outside'), path.join(root, base, 'link'));
  assert.throws(() => collect(root, base));
});
test('artifact file hashing reads only through an open descriptor, never a second path open', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-artifact-race-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  const artifact = path.join(root, base, 'asset.js');
  fs.mkdirSync(path.dirname(artifact), { recursive: true });
  const payload = 'fixture payload';
  fs.writeFileSync(artifact, payload);
  const origRead = fs.readFileSync;
  const pathReads = [];
  fs.readFileSync = function (target, ...args) {
    if (typeof target === 'string' && target === artifact)
      pathReads.push(target);
    return origRead.call(this, target, ...args);
  };
  t.after(() => {
    fs.readFileSync = origRead;
  });
  const files = collect(root, base);
  assert.equal(pathReads.length, 0);
  assert.equal(files.length, 1);
  assert.equal(files[0].sha256, sha256(payload));
});
test('artifact metadata is inspected only on open descriptors', (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'public-artifact-metadata-')
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  fs.mkdirSync(path.join(root, base), { recursive: true });
  fs.writeFileSync(path.join(root, base, 'asset.js'), 'inside');
  const origLstat = fs.lstatSync;
  const origFstat = fs.fstatSync;
  const pathChecks = [];
  let descriptorChecks = 0;
  fs.lstatSync = function (target, ...args) {
    pathChecks.push(target);
    return origLstat.call(this, target, ...args);
  };
  fs.fstatSync = function (fd, ...args) {
    assert.equal(typeof fd, 'number');
    descriptorChecks++;
    return origFstat.call(this, fd, ...args);
  };
  t.after(() => {
    fs.lstatSync = origLstat;
    fs.fstatSync = origFstat;
  });
  assert.equal(collect(root, base)[0].sha256, sha256('inside'));
  assert.deepEqual(pathChecks, []);
  assert.equal(descriptorChecks, 2);
});
test('artifact descriptors close when hashing fails', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-artifact-close-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  fs.mkdirSync(path.join(root, base), { recursive: true });
  fs.writeFileSync(path.join(root, base, 'asset.js'), 'inside');
  const origRead = fs.readFileSync;
  const origOpen = fs.openSync;
  const opened = [];
  fs.openSync = function (...args) {
    const fd = origOpen.apply(this, args);
    opened.push(fd);
    return fd;
  };
  fs.readFileSync = function (target, ...args) {
    if (typeof target === 'number') throw new Error('hash read failed');
    return origRead.call(this, target, ...args);
  };
  t.after(() => {
    fs.openSync = origOpen;
    fs.readFileSync = origRead;
  });
  assert.throws(() => collect(root, base), /hash read failed/);
  assert.equal(opened.length, 2);
  for (const fd of opened)
    assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});
test('artifact file open refuses symlink swap before hashing', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-artifact-swap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  const dir = path.join(root, base);
  fs.mkdirSync(dir, { recursive: true });
  const link = path.join(dir, 'payload.js');
  fs.writeFileSync(path.join(root, 'outside.js'), 'outside');
  fs.writeFileSync(link, 'inside');
  fs.unlinkSync(link);
  fs.symlinkSync(path.join(root, 'outside.js'), link);
  assert.throws(() => collect(root, base), /Unsafe artifact entry/);
});
test('artifact file open refuses symlink swap immediately before opening', (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'public-artifact-lstat-race-')
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = 'apps/meet/dist';
  const artifact = path.join(root, base, 'payload.js');
  fs.mkdirSync(path.dirname(artifact), { recursive: true });
  const payload = 'inside';
  fs.writeFileSync(artifact, payload);
  fs.writeFileSync(path.join(root, 'outside.js'), 'outside');
  const origOpen = fs.openSync;
  fs.openSync = function (target, ...args) {
    if (target === artifact) {
      fs.unlinkSync(artifact);
      fs.symlinkSync(path.join(root, 'outside.js'), artifact);
    }
    return origOpen.call(this, target, ...args);
  };
  t.after(() => {
    fs.openSync = origOpen;
  });
  assert.throws(() => collect(root, base), /Unsafe artifact entry/);
});
test('each Meet output requires its own emitted Worker entry inside the artifact', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-pair-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = 'apps/meet-realtime/dist/worker';
  fs.mkdirSync(path.join(root, directory), { recursive: true });
  const config = path.join(root, directory, 'wrangler.json');
  fs.writeFileSync(config, JSON.stringify({ main: '../outside.js' }));
  assert.throws(() => emittedWorker(root, directory));
  fs.writeFileSync(config, JSON.stringify({ main: 'index.js' }));
  assert.throws(() => emittedWorker(root, directory));
  fs.writeFileSync(
    path.join(root, directory, 'index.js'),
    'export default {};'
  );
  assert.equal(emittedWorker(root, directory), directory + '/index.js');
});

test('real command seam refuses zero/skipped summaries and nonzero exits', () => {
  for (const [summary, exit, accepted] of [
    ['# tests 0\n# fail 0\n# skipped 0', 0, false],
    ['# tests 2\n# fail 0\n# skipped 1', 0, false],
    ['# tests 2\n# fail 0\n# skipped 0', 1, false],
    ['# tests 2\n# fail 0\n# skipped 0', 0, true],
  ]) {
    const receipt = { commands: [], sourceSHA: source };
    const argv = [
      process.execPath,
      '-e',
      `console.log(${JSON.stringify(summary)}); process.exitCode=${exit}`,
    ];
    if (accepted) command(argv, receipt, { tests: true });
    else assert.throws(() => command(argv, receipt, { tests: true }));
    assert.equal(receipt.commands[0].qualified, accepted);
    assert.equal(receipt.commands[0].exit, exit);
  }
});

test('canonical unit and root plans cover all workspaces and split the longest suites across six shards', () => {
  const root = path.resolve(__dirname, '../..');
  const { discoverPackages } = require('./test-shards');
  const { discoverScriptTests } = require('../run-script-tests');
  const units = [0, 1, 2, 3, 4, 5].map((i) => plan('unit', i, root));
  for (const [i, p] of units.entries())
    assert.deepEqual(p.commands[0].argv, [
      process.execPath,
      'scripts/ci/run-test-shard.js',
      String(i),
      '6',
      '--coverage',
    ]);
  assert.match(
    fs.readFileSync(
      path.join(root, '.github/workflows/turbo-unit-tests.yaml'),
      'utf8'
    ),
    /command: node scripts\/ci\/run-test-shard\.js \$\{\{ matrix\.shard \}\} \$\{\{ needs\.changes\.outputs\.test_shard_count \}\} --coverage/
  );
  const targets = units.flatMap((p) => p.targets);
  const names = targets.filter((name) => !name.includes('#'));
  const split = ['meet-core', 'tasks-ui', 'ui', 'web'].map(
    (name) => `@tuturuuu/${name}`
  );
  assert.deepEqual(
    targets.filter((name) => name.includes('#')).sort(),
    split
      .flatMap((name) => [1, 2, 3, 4, 5, 6].map((i) => `${name}#${i}/6`))
      .sort()
  );
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(
    names.sort(),
    discoverPackages(root)
      .map((p) => p.name)
      .filter((name) => !split.includes(name))
      .sort()
  );
  const files = [0, 1, 2, 3].flatMap((i) => plan('root', i, root).targets);
  assert.equal(new Set(files).size, files.length);
  assert.deepEqual(files.sort(), discoverScriptTests().sort());
});
