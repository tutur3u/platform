const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { check, main, pinnedNode, verdicts } = require('./turbo-machine-check');
const { machineDigests, pattern } = require('./turbo-machine-digest');
const { builtByMain, localState } = require('./turbo-machine-files');
const { storable } = require('./turbo-snapshot-audit');
const { strictDigests } = require('./turbo-snapshot-strict');

const version = process.versions.node;
const commit = 'c'.repeat(40);
const run = 52_000_000_000;
const workflow = (first = version, second = version) =>
  [
    'jobs:',
    '  plan:',
    '    uses: x',
    '  type-check:',
    '    steps:',
    '      - with:',
    '          node-version: ' + first,
    '  type-check-pr:',
    '    steps:',
    '      - with:',
    '          node-version: ' + second,
    '  later:',
    '    steps: []',
    '',
  ].join('\n');
const pkg = (name, dependencies = {}) =>
  JSON.stringify({
    name: '@tuturuuu/' + name,
    scripts: { 'type-check': 'tsc --project tsconfig.json' },
    dependencies,
  });

function write(cwd, files) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  }
}

// app depends on types; other and meet stand alone.
function repository(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, encoding: 'utf8' }
    ).trim();
  const save = (files = {}) => {
    write(cwd, files);
    git('add', '-A');
    git('commit', '-qm', 'fixture', '--allow-empty');
  };
  git('init', '-q');
  save({
    'package.json': '{"workspaces":["apps/*","packages/*"]}',
    'bun.lock': '1',
    '.gitignore': 'dist\nnode_modules\nnext-env.d.ts\n.next\n.env.local\ntmp\n',
    '.github/workflows/type-check.yaml': workflow(),
    'apps/app/package.json': pkg('app', { '@tuturuuu/types': 'workspace:*' }),
    'apps/app/src/main.ts': "import '@tuturuuu/types';",
    'apps/meet/package.json': pkg('meet'),
    'apps/meet/src/main.ts': 'export {}',
    'packages/types/package.json': pkg('types'),
    'packages/types/src/index.ts': 'export {}',
    'packages/other/package.json': pkg('other'),
    'packages/other/src/index.ts': 'export {}',
  });
  return { cwd, git, save };
}

const everyone = ['apps/app', 'apps/meet', 'packages/other', 'packages/types'];
const tools = { node: 'v' + version, bun: '1.5.0' };

function start(t, options = {}) {
  const { cwd, git, save } = repository(t);
  const known = Object.fromEntries(
    [...machineDigests({ cwd, ...tools })].map(([dir, { digest }]) => [
      dir,
      digest,
    ])
  );
  const go = (changes = {}) => {
    const calls = [];
    const said = [];
    const exit = { ...options.exit, ...changes.exit };
    const chosen = (args) => {
      const named = args
        .filter((arg) => arg.startsWith('--filter=./'))
        .map((arg) => arg.slice('--filter=./'.length));
      return named.length ? named : everyone;
    };
    const status = check({
      cwd,
      home: cwd,
      platform: 'linux',
      arch: 'x64',
      input: JSON.stringify({ commit, results: known, run }),
      good: new Set([run]),
      bun: () => '1.5.0',
      say: (line) => said.push(line),
      turbo: {
        use() {},
        plan: (args) => [
          ...chosen(args).map((directory) => ({
            task: 'type-check',
            command: 'tsc',
            directory,
          })),
          ...(chosen(args).includes('apps/app')
            ? [{ task: 'build', command: 'tsc', directory: 'packages/types' }]
            : []),
          { task: 'build', command: '<NONEXISTENT>', directory: 'apps/app' },
        ],
        run(args) {
          calls.push(args);
          return changes.status ?? 0;
        },
        record(args) {
          calls.push(args);
          const tasks = chosen(args)
            .filter((directory) => directory !== changes.silent)
            .map((directory) => ({
              task: 'type-check',
              directory,
              cache: { status: changes.cache ?? 'MISS' },
              execution: { exitCode: exit[directory] ?? 0 },
            }));
          const failed = tasks.some(({ execution }) => execution.exitCode);
          return { status: failed ? 2 : 0, tasks };
        },
      },
      ...changes.options,
    });
    const text = said.join('\n');
    const all = calls.some((args) =>
      args.includes('--filter=!@tuturuuu/tanstack-web')
    );
    const checked = calls
      .filter((args) => args[0] === 'type-check')
      .flatMap(chosen)
      .sort();
    return { status, calls, text, all, checked };
  };
  return { cwd, git, save, known, go };
}

test('skips what main passed and says where the results came from', (t) => {
  const { go } = start(t);
  const { status, checked, text, calls } = go();
  assert.equal(status, 0);
  assert.deepEqual(checked, ['apps/meet']);
  assert.ok(calls[0].includes('--only'));
  assert.ok(calls[0].includes('--force'));
  assert.match(
    text,
    new RegExp("Reused from main's Linux check of " + commit + ': 3 of 4')
  );
  assert.match(text, /Checked on this machine: 1\./);
  assert.match(text, /does not count for a landing, a release or a review/);
  assert.match(text, /To check everything: bun type-check/);
  assert.doesNotMatch(text, /passed/i);
});

test('meet never has a machine digest', (t) => {
  const { cwd } = repository(t);
  assert.equal(machineDigests({ cwd, ...tools }).has('apps/meet'), false);
});

// Each entry changes a tracked file, or nothing the compiler could notice.
for (const [name, files, checked] of [
  [
    'an uncommitted error',
    { 'apps/app/src/main.ts': 'const a: number = "x"' },
    ['apps/app', 'apps/meet'],
  ],
  [
    'an uncommitted error in a dependency',
    { 'packages/types/src/index.ts': 'const a: number = "x"' },
    ['apps/app', 'apps/meet', 'packages/types'],
  ],
  [
    'files the compiler cannot read or main makes too',
    {
      'apps/app/.env.local': 'A=1',
      'apps/app/node_modules/x/index.d.ts': '1',
      'packages/types/dist/index.d.ts': '1',
      'tmp/notes.json': '{}',
    },
    ['apps/meet'],
  ],
])
  test('checks what is affected by ' + name, (t) => {
    const { cwd, go } = start(t);
    write(cwd, files);
    assert.deepEqual(go().checked, checked);
  });

// One such file ends all reuse, whichever workspace it belongs to.
for (const [name, file] of [
  ['an untracked source file', 'packages/types/src/new.ts'],
  ['a file in an unknown folder', 'packages/new/index.ts'],
  ['a file at the root', 'types.d.ts'],
  ['an ignored generated declaration', 'apps/app/next-env.d.ts'],
  ['an ignored folder with declarations', 'apps/app/.next/types/a.ts'],
  ['build output that main does not make', 'packages/other/dist/index.d.ts'],
  ['types a check does not write', 'apps/app/.cloudflare/types/index.d.ts'],
])
  test('everything runs beside ' + name, (t) => {
    const { cwd, go } = start(t);
    write(cwd, { [file]: '1' });
    const { all, text } = go();
    assert.ok(all);
    assert.ok(text.includes(file + ' is not in the commit'), text);
    assert.doesNotMatch(text, /Reused/);
  });

test('a file the check itself writes first does not count', (t) => {
  const { cwd, save } = start(t);
  const manifest = JSON.parse(pkg('other'));
  manifest.scripts['type-check'] = 'cf workers types && tsc';
  save({ 'packages/other/package.json': JSON.stringify(manifest) });
  write(cwd, { 'packages/other/.cloudflare/types/index.d.ts': '1' });
  assert.equal(localState(cwd).doubt, undefined);
  write(cwd, { 'packages/other/.cloudflare/types/more.d.ts': '1' });
  assert.match(localState(cwd).doubt, /more\.d\.ts/);
});

test('a needed build runs before the checks', (t) => {
  const { cwd, go } = start(t);
  write(cwd, { 'apps/app/src/main.ts': 'export const a = 1' });
  const { calls } = go();
  assert.deepEqual(calls[0], ['build', '--filter=./packages/types']);
  assert.equal(calls[1][0], 'type-check');
});

test('everything runs when a shared file, a link or a hidden file is in doubt', (t) => {
  const { cwd, git, go } = start(t);
  write(cwd, { 'bun.lock': '2' });
  assert.ok(go().all);
  git('checkout', '-q', 'bun.lock');
  assert.equal(go().all, false);

  git('update-index', '--assume-unchanged', 'bun.lock');
  write(cwd, { 'bun.lock': '3' });
  assert.ok(go().all);
  git('update-index', '--no-assume-unchanged', 'bun.lock');
  git('checkout', '-q', 'bun.lock');

  fs.symlinkSync('/etc', path.join(cwd, 'packages/other/src/extra'));
  assert.ok(go().all);
});

test('GIT_ variables of a hook do not hide changes', (t) => {
  const { cwd, git } = repository(t);
  const index = path.join(cwd, 'other-index');
  fs.copyFileSync(path.join(cwd, '.git/index'), index);
  write(cwd, { 'apps/app/src/main.ts': '2' });
  git('add', 'apps/app/src/main.ts');
  process.env.GIT_INDEX_FILE = index;
  t.after(() => delete process.env.GIT_INDEX_FILE);
  assert.ok(localState(cwd).dirs.has('apps/app'));
});

test('a committed error is never covered by the older result', (t) => {
  const { save, go } = start(t);
  save({ 'packages/types/src/index.ts': 'const a: number = "x"' });
  const result = go({ exit: { 'packages/types': 2 } });
  assert.deepEqual(result.checked, ['apps/app', 'apps/meet', 'packages/types']);
  assert.equal(result.status, 2);
  assert.doesNotMatch(result.text, /Reused/);
});

test('any doubt about the results, tools or platform means a full check', (t) => {
  const { known, go } = start(t);
  const input = (value) => ({ options: { input: JSON.stringify(value) } });
  const older = Object.fromEntries(
    Object.entries(known).map(([dir, d]) => [dir, d.replace('v1-', 'v2-')])
  );
  for (const changes of [
    { options: { input: '' } },
    input({ commit, results: {}, run }),
    input({ commit: 'main', results: known, run }),
    input({ commit, results: older, run }),
    input({ commit, results: known }),
    input({ commit, results: known, run: run - 1 }),
    { options: { good: undefined } },
    { options: { good: new Set() } },
    { options: { good: new Error('Reuse is stopped') } },
    { options: { bun: () => '1.4.9' } },
    { options: { platform: 'darwin' } },
    { options: { arch: 'arm64' } },
  ]) {
    const result = go(changes);
    assert.ok(result.all, JSON.stringify(changes));
    assert.match(result.text, /^Checking everything: /);
    assert.doesNotMatch(result.text, /Reused/);
  }
});

// Answers like GitHub for a main with the finished runs 2 and 1.
function github({ good = [], stop = [], status = 200, headers }, sent = []) {
  const now = new Date().toISOString();
  const entry = (id) => ({
    id,
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    run_started_at: now,
    created_at: now,
  });
  return async (url, options) => {
    sent.push(options.headers.authorization);
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/runs'))
      return Response.json(
        { workflow_runs: [entry(2), entry(1)] },
        { status, headers }
      );
    const ids = searchParams.get('name').endsWith('-stop') ? stop : good;
    const artifacts = ids.map((id) => ({
      expired: false,
      workflow_run: {
        id,
        head_branch: 'main',
        head_repository_id: 1,
        repository_id: 1,
      },
    }));
    return Response.json({ total_count: ids.length, artifacts });
  };
}

test('verdicts follow the rules for pull requests, without a credential', async () => {
  const ask = async ({ token, ...answers }) => {
    const sent = [];
    return { result: await verdicts(token, github(answers, sent)), sent };
  };
  const fine = await ask({ good: [1, 2] });
  assert.deepEqual([...fine.result], [2, 1]);
  assert.deepEqual(new Set(fine.sent), new Set([undefined]));
  // The stored run is good, but the newest finished one has no verdict.
  assert.match((await ask({ good: [1] })).result.message, /Run 2 /);
  const stopped = await ask({ good: [1, 2], stop: [2] });
  assert.match(stopped.result.message, /stopped/);
  const refused = await ask({ good: [1, 2], status: 403 });
  assert.match(refused.result.message, /403/);
  const limited = await ask({
    good: [1, 2],
    status: 403,
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '43200' },
  });
  assert.equal(
    limited.result.message,
    "GitHub's hourly request limit is used up until 12:00 UTC"
  );
  const hosted = await ask({ good: [1, 2], token: 'x' });
  assert.deepEqual(new Set(hosted.sent), new Set(['Bearer x']));
});

// Stands in for Turbo and notes the environment that every task would get.
const recorder = `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.mkdirSync('tmp', { recursive: true });
fs.appendFileSync('tmp/calls', JSON.stringify({ args, env: process.env }) + '\\n');
const named = args.filter((arg) => arg.startsWith('--filter=./'));
const dirs = named.length
  ? named.map((arg) => arg.slice('--filter=./'.length))
  : ${JSON.stringify(everyone)};
const tasks = dirs.map((directory) => ({
  task: 'type-check', command: 'tsc', directory, cache: { status: 'MISS' },
  execution: { exitCode: 0 },
}));
if (dirs.includes('apps/app'))
  tasks.push({ task: 'build', command: 'tsc', directory: 'packages/types' });
if (args.includes('--dry=json')) console.log(JSON.stringify({ tasks }));
if (args.includes('--summarize')) {
  fs.mkdirSync('.turbo/runs', { recursive: true });
  fs.writeFileSync('.turbo/runs/' + process.pid + '.json', JSON.stringify({ tasks }));
}
`;

test('the token of a hosted runner reaches GitHub but no task', async (t) => {
  const { cwd, save } = repository(t);
  save({ 'scripts/turbo-local.js': recorder });
  const results = Object.fromEntries(
    [...machineDigests({ cwd, ...tools })]
      .filter(([dir]) => dir !== 'apps/app')
      .map(([dir, { digest }]) => [dir, digest])
  );
  const before = { ...process.env };
  t.after(() => {
    for (const name of ['TURBO_PROOF_GITHUB_TOKEN', 'TTR_CACHE_COMPARE_LOG'])
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });
  delete process.env.TTR_CACHE_COMPARE_LOG;
  const token = 'planted-token';
  const go = async (good) => {
    process.env.TURBO_PROOF_GITHUB_TOKEN = token;
    const sent = [];
    const said = [];
    const inherited = [];
    const status = await main({
      cwd,
      home: cwd,
      platform: 'linux',
      arch: 'x64',
      input: JSON.stringify({ commit, results, run: 2 }),
      send: github({ good }, sent),
      say: (line) => said.push(line),
      bun: () => {
        inherited.push(process.env.TURBO_PROOF_GITHUB_TOKEN);
        return tools.bun;
      },
    });
    const calls = fs.readFileSync(path.join(cwd, 'tmp/calls'), 'utf8');
    fs.rmSync(path.join(cwd, 'tmp'), { recursive: true });
    fs.rmSync(path.join(cwd, '.turbo'), { recursive: true, force: true });
    assert.equal(status, 0);
    assert.deepEqual(new Set(sent), new Set(['Bearer ' + token]));
    assert.ok(!calls.includes(token));
    assert.ok(inherited.every((value) => value === undefined));
    const started = calls
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).args[1]);
    return { started, text: said.join('\n') };
  };
  // Two plans, the build of the declarations and the check itself.
  const reused = await go([1, 2]);
  assert.match(reused.text, /Reused from main/);
  assert.deepEqual(reused.started, [
    'type-check',
    'type-check',
    'build',
    'type-check',
  ]);
  // A full check after a refusal.
  const refused = await go([1]);
  assert.match(refused.text, /^Checking everything: /);
  assert.deepEqual(refused.started, ['type-check']);
});

test('a result Turbo does not report leads to a full check', (t) => {
  const { all, text } = start(t).go({ silent: 'apps/meet' });
  assert.ok(all);
  assert.doesNotMatch(text, /Reused/);
});

// The hash of such a task does not cover dependencies reused from main.
test('a stored local result is never replayed beside reused ones', (t) => {
  for (const cache of ['HIT', 'unknown']) {
    const { all, text } = start(t).go({ cache });
    assert.ok(all);
    assert.doesNotMatch(text, /Reused/);
  }
});

test('the Node version must be exact, equal in both jobs and installed', (t) => {
  const { cwd, save, go } = start(t);
  assert.equal(pinnedNode(cwd, 'HEAD'), version);
  for (const text of [workflow('24', '24'), workflow(version, '1.2.3')]) {
    save({ '.github/workflows/type-check.yaml': text });
    assert.throws(() => pinnedNode(cwd, 'HEAD'), /one exact Node version/);
  }
  save({ '.github/workflows/type-check.yaml': workflow('1.2.3', '1.2.3') });
  assert.match(go().text, /Node 1\.2\.3 is missing/);
});

test('a comparison checks everything and records each disagreement', (t) => {
  const { cwd, go } = start(t);
  const compareLog = path.join(cwd, 'tmp/compare.jsonl');
  fs.mkdirSync(path.dirname(compareLog));
  const result = go({
    exit: { 'packages/other': 2 },
    options: { platform: 'darwin', compareLog },
  });
  assert.equal(result.status, 2);
  assert.ok(result.all);
  assert.ok(result.calls[0].includes('--force'));
  assert.match(result.text, /Passed on main, not here: packages\/other/);
  assert.doesNotMatch(result.text, /Reused/);
  const lines = fs.readFileSync(compareLog, 'utf8').trim().split('\n');
  assert.deepEqual(
    lines.map((line) => {
      const { workspace, exitCode, main } = JSON.parse(line);
      return [workspace, exitCode, main];
    }),
    [
      ['apps/app', 0, commit],
      ['packages/other', 2, commit],
      ['packages/types', 0, commit],
    ]
  );
});

test('the audit signs machine digests beside the strict ones', () => {
  const machine = 'v1-' + 'a'.repeat(64);
  const summary = {
    execution: { exitCode: 0 },
    tasks: [
      {
        task: 'type-check',
        hash: 'b'.repeat(16),
        directory: 'apps/app',
        cache: { status: 'MISS' },
        execution: { exitCode: 0 },
      },
    ],
  };
  const digest = 'd'.repeat(64);
  assert.deepEqual(
    storable(
      summary,
      new Map([['apps/app', digest]]),
      new Map([['apps/app', { digest: machine }]])
    ),
    { ['b'.repeat(16)]: { workspace: 'apps/app', digest, machine } }
  );
  // A workspace the audit refused gets neither.
  assert.deepEqual(
    storable(summary, new Map(), new Map([['apps/app', { digest: machine }]])),
    {}
  );
});

test('CI never accepts a machine digest', (t) => {
  const { cwd } = repository(t);
  const digests = machineDigests({ cwd, ...tools });
  const strict = strictDigests({
    cwd,
    toolchain: { ...tools, platform: 'any', arch: 'any', image: 'any' },
  }).digests;
  for (const [dir, { digest }] of digests) {
    assert.match(digest, pattern);
    // Strict records must be 64 hexadecimal digits, which this can never be.
    assert.doesNotMatch(digest, /^[0-9a-f]{64}$/);
    assert.notEqual(digest.slice(3), strict.get(dir).digest);
  }
  const files = fs
    .readdirSync(__dirname)
    .filter((name) => /^turbo-.*\.js$/.test(name) && !name.includes('.test.'))
    .filter((name) =>
      /\bmachine\b/.test(fs.readFileSync(path.join(__dirname, name), 'utf8'))
    );
  assert.deepEqual(files.sort(), [
    'turbo-machine-check.js',
    'turbo-machine-digest.js',
    'turbo-machine-files.js',
    'turbo-machine-proof.js',
    'turbo-snapshot-audit.js',
    // Only names a set of results, to see whether it was stored before.
    'turbo-snapshot-writer.js',
    'turbo-snapshot.js',
  ]);
});

test('a snapshot carries machine digests but restores by the strict one', (t) => {
  const { zstdCompressSync } = require('node:zlib');
  const { pack, restore } = require('./turbo-snapshot');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-pack-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [source, target] = ['source', 'target'].map((name) => {
    fs.mkdirSync(path.join(root, name));
    return path.join(root, name);
  });
  const header = Buffer.alloc(512);
  header.write('apps/app/.turbo/turbo-type-check.log');
  header.write('0000644\0', 100);
  header.write('00000000000\0', 124);
  header.write('ustar\x0000', 257);
  header[156] = 48;
  header.fill(' ', 148, 156);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  const hash = 'e'.repeat(16);
  fs.writeFileSync(
    path.join(source, hash + '.tar.zst'),
    zstdCompressSync(Buffer.concat([header, Buffer.alloc(1024)]))
  );
  fs.writeFileSync(path.join(source, hash + '-meta.json'), '{}');
  const machine = 'v1-' + 'a'.repeat(64);
  const digest = 'd'.repeat(64);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const common = { family: 'type-check', scope: 'main' };
  assert.ok(
    pack({
      ...common,
      source,
      target,
      key: privateKey,
      code: 'code',
      tasks: { [hash]: { workspace: 'apps/app', digest, machine } },
    })
  );
  const index = JSON.parse(
    fs.readFileSync(path.join(target, 'index.json'), 'utf8')
  );
  assert.deepEqual(JSON.parse(index.body).tasks[hash], {
    workspace: 'apps/app',
    digest,
    machine,
  });
  const install = (value) =>
    restore({
      ...common,
      source: target,
      target: path.join(root, 'cache-' + value.slice(0, 2)),
      publicKey,
      digests: new Map([['apps/app', { digest: value }]]),
    });
  assert.equal(install(machine).size, 0);
  assert.equal(install(digest).size, 1);
});

// Only the command itself may reach this reuse. Landing, review, release and
// signing scripts use the ordinary task runner.
test('nothing else in the repository starts a check with reused results', () => {
  const root = path.resolve(__dirname, '../..');
  let found = '';
  try {
    found = execFileSync(
      'git',
      [
        'grep',
        '-lE',
        'ttr cache|turbo-machine-check|TTR_CACHE_COMPARE_LOG',
        '--',
        '.github',
        'apps',
        'packages',
        'scripts',
        'package.json',
        ':!apps/docs',
        ':!packages/sdk/src/cli',
        ':!scripts/ci/turbo-machine-*',
      ],
      { cwd: root, encoding: 'utf8' }
    );
  } catch (error) {
    // git grep exits with 1 when nothing matches.
    assert.equal(error.status, 1);
  }
  assert.equal(found, '');
});

test('the list of build output matches the workspaces that exist', () => {
  const root = path.resolve(__dirname, '../..');
  for (const dir of builtByMain)
    assert.ok(fs.existsSync(path.join(root, dir, 'package.json')), dir);
});
