const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zstdCompressSync } = require('node:zlib');
const { pack, restore } = require('./turbo-snapshot');
const { audit, storable } = require('./turbo-snapshot-audit');
const { strictDigests } = require('./turbo-snapshot-strict');

const toolchain = {
  node: 'v24.1.0',
  bun: '1.5.0',
  platform: 'linux',
  arch: 'x64',
  image: 'ubuntu24/1',
};
const pkg = (name, extra = {}) =>
  JSON.stringify({
    name: '@tuturuuu/' + name,
    scripts: { 'type-check': 'tsc --project tsconfig.json' },
    ...extra,
  });

// app declares lib; lib reaches helper by path only; other is unrelated.
function repository(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, encoding: 'utf8' }
    );
  const commit = (files = {}) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'fixture', '--allow-empty');
  };
  git('init', '-q');
  commit({
    'package.json': '{"workspaces":["apps/*","packages/*"]}',
    'bun.lock': '1',
    'config/shared.ts': 'export {}',
    'scripts/release.js': '1',
    'scripts/ci/rules.mjs': '1',
    'README.md': '1',
    'apps/app/package.json': pkg('app', {
      dependencies: { '@tuturuuu/lib': 'workspace:*' },
    }),
    'apps/app/src/main.ts': "import '@tuturuuu/lib';",
    'packages/lib/package.json': pkg('lib'),
    'packages/lib/src/index.ts': "export * from '../../helper/src/index.js';",
    'packages/lib/src/index.test.ts': "import '../../other/src/index';",
    'packages/helper/package.json': pkg('helper'),
    'packages/helper/src/index.ts': 'export {}',
    'packages/other/package.json': pkg('other'),
    'packages/other/src/index.ts': 'export {}',
  });
  const digests = (tools = toolchain) =>
    strictDigests({ cwd, toolchain: tools });
  // The workspaces whose digest a commit replaces or removes.
  const changed = (files, tools) => {
    const before = digests().digests;
    commit(files);
    const after = digests(tools).digests;
    return [...before]
      .filter(([dir, { digest }]) => after.get(dir)?.digest !== digest)
      .map(([dir]) => dir.split('/')[1])
      .sort();
  };
  return { cwd, commit, digests, changed };
}
const everyone = ['app', 'helper', 'lib', 'other'];

for (const [name, files, expected] of [
  ['its own file', { 'apps/app/src/main.ts': '1' }, ['app']],
  ['an added file', { 'apps/app/src/new.ts': '1' }, ['app']],
  [
    'a declared dependency',
    {
      'packages/lib/src/index.ts': "export * from '../../helper/src/index';//",
    },
    ['app', 'lib'],
  ],
  [
    'a workspace reached by an undeclared import, own or of a dependency',
    { 'packages/helper/src/index.ts': 'export const a = 1' },
    ['app', 'helper', 'lib'],
  ],
  [
    'a workspace that only a test reaches, for the owner of the test',
    { 'packages/other/src/index.ts': 'export const a = 1' },
    ['lib', 'other'],
  ],
  ['a shared file', { 'config/shared.ts': '1' }, everyone],
  ['the lockfile', { 'bun.lock': '2' }, everyone],
  [
    'the check workflow',
    { '.github/workflows/type-check.yaml': '1' },
    everyone,
  ],
  [
    'nothing relevant',
    {
      'README.md': '2',
      'scripts/release.js': '2',
      'scripts/ci/rules.mjs': '2',
      '.github/workflows/other.yaml': '1',
      'apps/docs/page.mdx': '1',
    },
    [],
  ],
])
  test('a digest changes with ' + name, (t) => {
    assert.deepEqual(repository(t).changed(files), expected);
  });

test('an excluded shared file counts, with what it loads, once a check reads it', (t) => {
  const { commit, changed } = repository(t);
  commit({
    'apps/app/src/main.ts': "import '../../../scripts/ci/rules.mjs';",
    'scripts/ci/rules.mjs': "import './deeper.mjs';",
    'scripts/ci/deeper.mjs': '1',
  });
  assert.deepEqual(changed({ 'scripts/ci/deeper.mjs': '2' }), ['app']);
  assert.deepEqual(changed({ 'scripts/ci/rules.mjs': '2' }), ['app']);
});

test('an undeclared import added by a pull request joins the closure at once', (t) => {
  for (const [file, text] of [
    ['apps/app/src/main.ts', "import type { A } from '@tuturuuu/other';"],
    [
      'apps/app/src/main.ts',
      "type A = import('../../../packages/other/src').A",
    ],
    [
      'apps/app/src/main.ts',
      '/// <reference path="../../../packages/other/a.d.ts" />',
    ],
    ['apps/app/tsconfig.json', '{"include":["../../packages/other/src/**"]}'],
    [
      'apps/app/tsconfig.json',
      '{"references":[{"path":"../../packages/other"}]}',
    ],
    [
      'apps/app/tsconfig.json',
      '{"compilerOptions":{"paths":{"o/*":["../../packages/other/src/*"]}}}',
    ],
  ]) {
    const { changed, digests } = repository(t);
    assert.deepEqual(changed({ [file]: text }), ['app'], text);
    assert.ok(
      digests().digests.get('apps/app').dirs.has('packages/other'),
      text
    );
    assert.deepEqual(
      changed({ 'packages/other/src/index.ts': '2' }),
      ['app', 'lib', 'other'],
      text
    );
  }
});

test('each part of the toolchain is bound and none may be missing', (t) => {
  const { changed, digests } = repository(t);
  for (const key of Object.keys(toolchain)) {
    assert.deepEqual(changed({}, { ...toolchain, [key]: 'x' }), everyone, key);
    assert.throws(() => digests({ ...toolchain, [key]: '' }), /toolchain/);
  }
});

test('whatever cannot be established leaves the workspace without a digest', (t) => {
  const script = (value) => ({
    'apps/app/package.json': pkg('app', { scripts: { 'type-check': value } }),
  });
  for (const files of [
    script('cf workers types && tsc'),
    script('node ../../scripts/release.js'),
    script('tsc; true'),
    script('tsc -p ../../packages/lib'),
    script('bun run missing'),
    { 'apps/app/tsconfig.json': '{"include":["../../packages/*/src"]}' },
    { 'apps/app/tsconfig.json': '{"include":["../../../elsewhere"]}' },
    {
      'apps/app/package.json': pkg('app', {
        dependencies: { '@tuturuuu/gone': 'workspace:*' },
      }),
    },
  ]) {
    const { commit, digests } = repository(t);
    commit(files);
    const { digests: found, refused } = digests();
    assert.equal(found.has('apps/app'), false, JSON.stringify(files));
    assert.ok(refused.has('apps/app'));
    assert.ok(found.has('packages/other'));
  }
  const { cwd, commit } = repository(t);
  fs.symlinkSync('../../README.md', path.join(cwd, 'packages/lib/link'));
  commit();
  const { refused } = strictDigests({ cwd, toolchain });
  assert.deepEqual([...refused.keys()].sort(), ['apps/app', 'packages/lib']);
});

test('the audit rejects a read outside the closure, for the reader and its dependents', async (t) => {
  const { cwd, commit } = repository(t);
  commit({ '.gitignore': 'node_modules\ngenerated\n' });
  const root = fs.realpathSync(cwd);
  const run = async (reads) => {
    const list = async (_root, project) => {
      const dir = path.relative(root, path.dirname(project));
      return [dir + '/package.json', ...(reads[dir] ?? [])].map((file) =>
        path.join(root, file)
      );
    };
    const { passed } = await audit({ cwd, toolchain, list, workers: 2 });
    return [...passed.keys()].map((dir) => dir.split('/')[1]).sort();
  };
  assert.deepEqual(await run({}), everyone);
  assert.deepEqual(
    await run({ 'packages/lib': ['packages/helper/src/index.ts'] }),
    everyone
  );
  assert.deepEqual(
    await run({ 'packages/helper': ['packages/other/src/index.ts'] }),
    ['other']
  );
  assert.deepEqual(await run({ 'apps/app': ['scripts/release.js'] }), [
    'helper',
    'lib',
    'other',
  ]);
  assert.deepEqual(await run({ 'apps/app': ['missing.ts'] }), [
    'helper',
    'lib',
    'other',
  ]);
  // A test of a dependency has links that the closure of app does not follow.
  assert.deepEqual(
    await run({ 'apps/app': ['packages/lib/src/index.test.ts'] }),
    ['helper', 'lib', 'other']
  );
  // Nor would it notice a missing target of such a file being added later.
  const helper = 'packages/lib/src/__tests__/helper.ts';
  for (const [text, expected] of [
    ["import '../index';", everyone],
    ["import '../../../../scripts/later';", ['helper', 'lib', 'other']],
    ["import '../../../later/src';", ['helper', 'lib', 'other']],
  ]) {
    commit({ [helper]: text });
    assert.deepEqual(await run({ 'apps/app': [helper] }), expected, text);
  }
  // An installed package is fixed by the lockfile; a link to a workspace is not.
  fs.mkdirSync(path.join(root, 'node_modules/@tuturuuu'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules/dep.d.ts'), '');
  fs.symlinkSync(
    path.join(root, 'packages/other'),
    path.join(root, 'node_modules/@tuturuuu/other')
  );
  assert.deepEqual(
    await run({ 'apps/app': ['node_modules/dep.d.ts'] }),
    everyone
  );
  assert.deepEqual(
    await run({ 'apps/app': ['node_modules/@tuturuuu/other/src/index.ts'] }),
    ['helper', 'lib', 'other']
  );
});

test('only fresh successful type checks of audited workspaces may be stored', () => {
  const task = (hash, changes = {}) => ({
    task: 'type-check',
    hash: hash.repeat(16),
    directory: 'apps/app',
    cache: { status: 'MISS' },
    execution: { exitCode: 0 },
    ...changes,
  });
  const passed = new Map([['apps/app', 'd'.repeat(64)]]);
  const tasks = [
    task('a'),
    task('b', { task: 'build' }),
    task('c', { cache: { status: 'HIT' } }),
    task('d', { execution: { exitCode: 1 } }),
    task('e', { directory: 'packages/lib' }),
  ];
  assert.deepEqual(storable({ execution: { exitCode: 0 }, tasks }, passed), {
    ['a'.repeat(16)]: { workspace: 'apps/app', digest: 'd'.repeat(64) },
  });
  assert.throws(
    () => storable({ execution: { exitCode: 1 }, tasks }, passed),
    /Incomplete/
  );
});

// A task archive with one empty file per name.
function archive(...names) {
  const blocks = names.map((name) => {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write('00000000000', 124);
    header.write('0', 156);
    header.write('ustar\x0000', 257);
    header.fill(32, 148, 156);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(sum.toString(8).padStart(7, '0') + '\0', 148);
    return header;
  });
  return zstdCompressSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

function stored(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const source = path.join(root, 'source');
  const target = path.join(root, 'signed');
  fs.mkdirSync(source);
  fs.mkdirSync(target);
  const tasks = {};
  const add = (letter, workspace, digest, names) => {
    const hash = letter.repeat(16);
    names ??= [workspace + '/.turbo/turbo-type-check.log'];
    fs.writeFileSync(path.join(source, hash + '.tar.zst'), archive(...names));
    fs.writeFileSync(path.join(source, hash + '-meta.json'), '{}');
    if (digest) tasks[hash] = { workspace, digest };
  };
  const base = { family: 'type-check', scope: 'main' };
  const save = () =>
    pack({
      ...base,
      source,
      target,
      tasks,
      key: privateKey,
      code: 'main tree',
    });
  const load = (digests, changes = {}) =>
    [
      ...restore({
        ...base,
        source: target,
        target: path.join(root, 'cache'),
        publicKey,
        code: 'other tree',
        digests,
        ...changes,
      }),
    ].map((hash) => hash[0]);
  const rewrite = (change, resign = true) => {
    const index = path.join(target, 'index.json');
    const { body, signature } = JSON.parse(fs.readFileSync(index, 'utf8'));
    const manifest = JSON.parse(body);
    change(manifest);
    const next = JSON.stringify(manifest);
    fs.writeFileSync(
      index,
      JSON.stringify({
        body: next,
        signature: resign
          ? sign(null, Buffer.from(next), privateKey).toString('base64')
          : signature,
      })
    );
  };
  return { root, add, save, load, rewrite };
}
const one = '1'.repeat(64);
const two = '2'.repeat(64);
const current = new Map([
  ['apps/app', { digest: one }],
  ['packages/lib', { digest: two }],
]);

test('another tree installs matching entries and ignores all others', (t) => {
  const { root, add, save, load } = stored(t);
  add('a', 'apps/app', one);
  add('b', 'packages/lib', one);
  add('c', 'packages/gone', two);
  add('d', 'apps/app');
  assert.ok(save());
  assert.deepEqual(load(current), ['a']);
  assert.deepEqual(fs.readdirSync(path.join(root, 'cache')).sort(), [
    'a'.repeat(16) + '-meta.json',
    'a'.repeat(16) + '.tar.zst',
  ]);
  assert.throws(() => load(undefined), /code mismatch/);
});

test('an archive that does not belong to its recorded workspace is not signed', (t) => {
  const { add, save, load } = stored(t);
  add('a', 'apps/app', one, ['packages/lib/.turbo/turbo-type-check.log']);
  add('b', 'apps/app', one, ['apps/app/.turbo/turbo-build.log']);
  add('c', 'apps/app', one, [
    'apps/app/.turbo/turbo-type-check.log',
    'apps/apple/file',
  ]);
  assert.equal(save(), false);
  add('d', 'packages/lib', two);
  assert.ok(save());
  assert.deepEqual(load(current), ['d']);
});

test('forged, missing or malformed digests and older formats are never reused', (t) => {
  const a = 'a'.repeat(16);
  for (const [change, resign, expected] of [
    [(m) => (m.tasks[a].digest = one), false, /signature/],
    [(m) => delete m.tasks, true, []],
    [(m) => delete m.tasks[a], true, []],
    [(m) => delete m.tasks[a].digest, true, []],
    [(m) => (m.tasks[a].digest = one.slice(1)), true, []],
    [(m) => (m.tasks[a].workspace = '../apps/app'), true, []],
    [(m) => (m.version = 2), true, /scope mismatch/],
  ]) {
    const { root, add, save, load, rewrite } = stored(t);
    add('a', 'apps/app', two);
    assert.ok(save());
    assert.deepEqual(load(current), []);
    rewrite(change, resign);
    // A workspace without a digest here must not match a record without one.
    const digests = new Map(current).set('../apps/app', { digest: two });
    if (Array.isArray(expected)) {
      assert.deepEqual(load(digests), expected);
      assert.deepEqual(load(new Map([['apps/app', {}]])), expected);
    } else assert.throws(() => load(digests), expected);
    assert.equal(fs.existsSync(path.join(root, 'cache')), false);
  }
});

test('strict reuse is refused for other families and for unsigned results', (t) => {
  const { add, save, load, rewrite } = stored(t);
  add('a', 'apps/app', one);
  assert.ok(save());
  rewrite((manifest) => (manifest.family = 'app-web'));
  assert.throws(() => load(current, { family: 'app-web' }), /limited/);
  rewrite((manifest) => {
    manifest.family = 'type-check';
    manifest.scope = 'pr-7';
  });
  assert.throws(() => load(current, { scope: 'pr-7' }), /limited/);
});

test('one variable controls the strict path, and only the listed workflows read snapshots', (t) => {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { evaluateExpression } = require('./github-expression-test-helper');
  const { jobs } = readWorkflow('type-check.yaml');
  const github = {
    event_name: 'push',
    ref: 'refs/heads/main',
    repository: 'tutur3u/platform',
    actor: 'owner',
    triggering_actor: 'owner',
    run_attempt: 1,
    event: {},
  };
  const steps = { compile: { outcome: 'success' } };
  const needs = {
    'type-check': {
      result: 'success',
      outputs: { audited: 'true', staged: '1' },
    },
  };
  // Main skips `plan`, an ancestor of this job. GitHub adds success() to a
  // condition without a status function, and that is false after a skipped job.
  assert.match(jobs['publish-snapshots'].if, /^!cancelled\(\) && /);
  const step = jobs['type-check'].steps.find(({ id }) => id === 'audit');
  const active = (key, changes = {}, general = '') => {
    const vars = {
      TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY: key,
      TURBO_SNAPSHOT_PUBLIC_KEY: general,
      TURBO_PILOT_PUBLIC_KEY: '',
    };
    const context = { github: { ...github, ...changes }, vars, steps, needs };
    return [step.if, jobs['publish-snapshots'].if].map((condition) =>
      Boolean(evaluateExpression(condition, context))
    );
  };
  assert.deepEqual(active('key'), [true, true]);
  assert.deepEqual(active(''), [false, false]);
  assert.deepEqual(active('', {}, 'general'), [false, false]);
  assert.deepEqual(active('key', { run_attempt: 2 }), [false, false]);
  assert.deepEqual(active('key', { ref: 'refs/heads/land/x' }), [false, false]);
  const { outputs } = needs['type-check'];
  for (const name of ['audited', 'staged']) {
    const value = outputs[name];
    outputs[name] = '';
    assert.deepEqual(active('key'), [true, false]);
    outputs[name] = value;
  }
  for (const result of ['failure', 'cancelled', 'skipped']) {
    needs['type-check'].result = result;
    assert.deepEqual(active('key'), [true, false]);
  }
  const workflows = path.resolve(__dirname, '../../.github/workflows');
  const readers = fs
    .readdirSync(workflows)
    .filter((file) =>
      /setup-turbo-fallback-cache\/snapshot|TURBO_(?:TYPE_CHECK_)?SNAPSHOT_PUBLIC_KEY/.test(
        fs.readFileSync(path.join(workflows, file), 'utf8')
      )
    );
  assert.deepEqual(readers.sort(), [
    'app-builds-affected.yaml',
    'type-check.yaml',
  ]);
  // The Type Check switch must not reach the other families, nor theirs it.
  for (const file of ['app-builds-affected.yaml', 'turbo-unit-tests.yaml'])
    assert.doesNotMatch(
      fs.readFileSync(path.join(workflows, file), 'utf8'),
      /TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY/
    );
  assert.doesNotMatch(
    fs.readFileSync(path.join(workflows, 'type-check.yaml'), 'utf8'),
    /vars\.TURBO_SNAPSHOT_PUBLIC_KEY/
  );
  const action = fs.readFileSync(
    path.resolve(
      workflows,
      '../actions/setup-turbo-fallback-cache/snapshot/action.yml'
    ),
    'utf8'
  );
  assert.deepEqual(
    [...action.matchAll(/SNAPSHOT_PUBLIC_KEY: (.+)/g)].map(([, key]) => key),
    Array(2).fill('${{ inputs.public-key }}')
  );
  assert.doesNotMatch(action, /actions\/cache\//);
  const keys = (file) =>
    Object.values(readWorkflow(file).jobs)
      .flatMap(({ steps = [] }) => steps)
      .filter(({ uses }) => uses?.endsWith('/snapshot'))
      .map((step) => step.with['public-key']);
  assert.deepEqual(
    keys('type-check.yaml'),
    Array(4).fill('${{ vars.TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY }}')
  );
  assert.deepEqual(
    keys('app-builds-affected.yaml'),
    Array(2).fill('${{ vars.TURBO_SNAPSHOT_PUBLIC_KEY }}')
  );
  // Storing may fail quietly, so both jobs say in the summary what happened.
  const reports = ['type-check', 'publish-snapshots'].map(
    (id) => jobs[id].steps.find(({ name }) => /^Report st/.test(name)).run
  );
  for (const [i, [id, good]] of [
    ['STAGED', 'handed to the signing job.'],
    ['STORED', 'stored.'],
  ].entries())
    for (const value of ['7', '']) {
      const { cwd } = repository(t);
      const file = path.join(cwd, 'summary');
      const log = execFileSync('bash', ['-euo', 'pipefail', '-c', reports[i]], {
        env: { ...process.env, [id]: value, GITHUB_STEP_SUMMARY: file },
        encoding: 'utf8',
      });
      assert.equal(
        fs.readFileSync(file, 'utf8'),
        'Type Check results: ' + (value ? good : 'not stored.') + '\n'
      );
      assert.equal(log.startsWith('::warning '), !value);
    }
  // Unit tests pass no key, so they cannot store or reuse a result.
  assert.deepEqual(keys('turbo-unit-tests.yaml'), []);
});

test('results saved and signed on main reach a pull request with other code', (t) => {
  const { cwd, commit, digests } = repository(t);
  commit({ '.gitignore': '.turbo\nrun\n' });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const turbo = path.join(cwd, '.turbo');
  const bin = path.join(cwd, 'run');
  for (const dir of [turbo + '/cache', turbo + '/incoming', bin])
    fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(bin + '/bun', '#!/bin/sh\necho 1.5.0\n', { mode: 0o755 });
  const repo = { full_name: 'tutur3u/platform' };
  fs.writeFileSync(
    bin + '/event.json',
    JSON.stringify({
      repository: repo,
      pull_request: {
        number: 7,
        head: { repo },
        base: { repo, ref: 'main' },
        user: { login: 'author' },
      },
    })
  );
  const run = (script, phase, changes = {}) => {
    fs.writeFileSync(bin + '/result', '');
    execFileSync(process.execPath, [path.join(__dirname, script)], {
      cwd,
      env: {
        PATH: bin + path.delimiter + process.env.PATH,
        GITHUB_REPOSITORY: repo.full_name,
        GITHUB_ACTOR: 'author',
        GITHUB_TRIGGERING_ACTOR: 'author',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
        GITHUB_EVENT_PATH: bin + '/event.json',
        GITHUB_OUTPUT: bin + '/result',
        RUNNER_TEMP: bin,
        ImageOS: 'image',
        ImageVersion: '1',
        SNAPSHOT_PUBLIC_KEY: publicKey.export({ format: 'pem', type: 'spki' }),
        SNAPSHOT_FAMILY: 'type-check',
        SNAPSHOT_PHASE: phase,
        ...changes,
      },
    });
    return fs.readFileSync(bin + '/result', 'utf8');
  };
  const { digests: found } = digests({
    node: process.version,
    bun: '1.5.0',
    platform: process.platform,
    arch: process.arch,
    image: 'image',
  });
  const tasks = {};
  for (const [letter, workspace] of [
    ['a', 'apps/app'],
    ['b', 'packages/other'],
  ]) {
    const hash = letter.repeat(16);
    const file = path.join(turbo, 'cache', hash);
    const log = workspace + '/.turbo/turbo-type-check.log';
    fs.writeFileSync(file + '.tar.zst', archive(log));
    fs.writeFileSync(file + '-meta.json', '{}');
    tasks[hash] = { workspace, digest: found.get(workspace).digest };
  }
  // Main restores nothing, and saves nothing before the audit has run.
  const cache = path.join(turbo, 'cache');
  fs.renameSync(cache, cache + '-new');
  run('turbo-snapshot-task.js', 'restore');
  assert.equal(fs.existsSync(cache), false);
  fs.renameSync(cache + '-new', cache);
  assert.equal(run('turbo-snapshot-task.js', 'save'), '');
  fs.writeFileSync(turbo + '/strict-tasks.json', JSON.stringify(tasks));
  assert.equal(run('turbo-snapshot-task.js', 'save'), 'ready=true\n');
  fs.renameSync(turbo + '/snapshot-main', turbo + '/candidate-type-check');
  assert.equal(
    run('turbo-snapshot.js', 'publish', {
      SNAPSHOT_SIGNING_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    }),
    'ready=true\n'
  );
  fs.renameSync(
    turbo + '/snapshot-main/snapshot.json',
    turbo + '/incoming/snapshot.json'
  );
  commit({ 'apps/app/src/main.ts': 'export {}' });
  const restored = (script, attempt, changes) => {
    fs.rmSync(cache, { recursive: true, force: true });
    fs.rmSync(turbo + '/snapshot-main', { recursive: true, force: true });
    run(script, 'restore', { GITHUB_RUN_ATTEMPT: attempt, ...changes });
    return fs.existsSync(cache) ? fs.readdirSync(cache).sort() : [];
  };
  const pr = {
    GITHUB_REF: 'refs/pull/7/merge',
    GITHUB_EVENT_NAME: 'pull_request',
  };
  const b = 'b'.repeat(16);
  assert.deepEqual(restored('turbo-snapshot-task.js', '2', pr), [
    b + '-meta.json',
    b + '.tar.zst',
  ]);
  // Even with a new task to share, a pull request is read-only.
  const extra = 'c'.repeat(16);
  for (const suffix of ['-meta.json', '.tar.zst'])
    fs.copyFileSync(
      path.join(cache, b + suffix),
      path.join(cache, extra + suffix)
    );
  assert.equal(
    run('turbo-snapshot-task.js', 'save', { ...pr, GITHUB_RUN_ATTEMPT: '2' }),
    ''
  );
  assert.equal(fs.existsSync(turbo + '/snapshot-pr-7'), false);
  // A new version of the same image changes nothing.
  const newer = { ...pr, ImageVersion: '2' };
  assert.equal(restored('turbo-snapshot-task.js', '6', newer).length, 2);
  // Another image, no key, or an entry point without strict digests: nothing.
  const other = { ...pr, ImageOS: 'other' };
  assert.deepEqual(restored('turbo-snapshot-task.js', '3', other), []);
  const off = { ...pr, SNAPSHOT_PUBLIC_KEY: 'off' };
  assert.deepEqual(restored('turbo-snapshot-task.js', '4', off), []);
  assert.deepEqual(restored('turbo-snapshot.js', '5', pr), []);
});
