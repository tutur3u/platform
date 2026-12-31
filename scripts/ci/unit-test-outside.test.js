const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const commit = 'c'.repeat(40);
const block = 'scripts/ci/refuse-outside-connections.cjs';
const notes = '.turbo/outside-connections';

// A stand-in for Bun. Each task is a Node process of its own, as in a real run,
// that swallows its failed request and passes. It keeps the options it saw.
const bun = `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('1.5.0');
for (const arg of args.filter((value) => /^--filter=[^!]/.test(value))) {
  const name = arg.slice(9);
  fs.appendFileSync(__dirname + '/options', JSON.stringify({ name, options: process.env.NODE_OPTIONS }) + '\\n');
  const task = "fetch('https://service.invalid/rest').catch(() => {})";
  if (fs.existsSync(__dirname + '/outside-' + name))
    process.exitCode ||= spawnSync(process.execPath, ['-e', task]).status;
}
`;

// The real scripts in a checkout of their own, with one reusable workspace.
function checkout(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-test-outside-'));
  const root = fs.realpathSync(made);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text, options) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text, options);
  };
  const needed =
    /^(?:refuse-outside-connections\.cjs|(?:run-test-shard|test-shards|disposable-redis|test-reads|turbo-snapshot[\w-]*|unit-test-[\w-]+)\.js)$/;
  for (const name of fs.readdirSync(__dirname))
    if (needed.test(name))
      write('scripts/ci/' + name, fs.readFileSync(path.join(__dirname, name)));
  const times = { cite: 5, a: 90, b: 80, c: 70, d: 60 };
  write('scripts/ci/test-shard-durations.json', JSON.stringify(times));
  for (const name of Object.keys(times))
    write(
      `packages/${name}/package.json`,
      JSON.stringify({ name, scripts: { test: 'vitest run' } })
    );
  write('apps/.keep', '');
  write('package.json', '{}');
  write(
    '.gitignore',
    '.turbo\ncoverage\nout\n/bun\n/options\n/outside-*\n/event.json\n'
  );
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args],
      { cwd: root, stdio: 'pipe' }
    );
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x', '--no-verify');
  write('bun', bun, { mode: 0o755 });
  write(
    'event.json',
    JSON.stringify({ repository: { full_name: 'tutur3u/platform' } })
  );
  const load = (name) => require(path.join(root, 'scripts/ci', name));
  return { root, write, load };
}

const only = (root) => `--require=${JSON.stringify(path.join(root, block))}`;

function runShard(t, outside) {
  const { root, write } = checkout(t);
  if (outside) write('outside-' + outside, '');
  const result = spawnSync(
    process.execPath,
    ['scripts/ci/run-test-shard.js', '0', '1', '--coverage'],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        PATH: root + path.delimiter + process.env.PATH,
        HOME: root,
        NODE_OPTIONS: '--no-deprecation',
        GITHUB_ACTOR: 'author',
        GITHUB_TRIGGERING_ACTOR: 'author',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: path.join(root, 'event.json'),
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_SHA: commit,
        GITHUB_WORKFLOW_SHA: commit,
        ImageOS: 'ubuntu',
        ImageVersion: '1',
        UNIT_TEST_REUSE: 'reuse',
      },
    }
  );
  const seen = fs
    .readFileSync(path.join(root, 'options'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  return { ...result, root, seen };
}

test('a reused suite starts with the block and no other option', (t) => {
  const { root, seen, status, stdout, stderr } = runShard(t);
  assert.equal(status, 0, stdout + stderr);
  const optionsOf = (name) =>
    seen.filter((entry) => entry.name === name).map(({ options }) => options);
  assert.deepEqual(optionsOf('cite'), [only(root)]);
  assert.deepEqual(optionsOf('a'), ['--no-deprecation ' + only(root)]);
});

test('a swallowed refusal in a reused suite fails the shard', (t) => {
  const { status, stdout, stderr } = runShard(t, 'cite');
  assert.equal(status, 1, stdout + stderr);
  assert.match(stderr, /^Refused a connection to service\.invalid from /mu);
});

// One recorded task that passed, as a real process with the fixed environment.
function record(t) {
  const { root, write, load } = checkout(t);
  const { unitTestEnvironment } = load('unit-test-environment');
  const { unitTestDigests } = load('unit-test-inputs');
  const { resetNotes } = load('unit-test-outside');
  const toolchain = {
    node: 'a',
    bun: 'b',
    platform: 'c',
    arch: 'd',
    image: 'e',
  };
  const only = ['packages/cite'];
  const state = unitTestDigests({ cwd: root, toolchain, only });
  assert.deepEqual([...state.refused], []);
  const kinds = ['list', 'missing', 'wrote', 'touched', 'after', 'links'];
  write(
    'out/packages__cite.json',
    JSON.stringify({
      lines: 1,
      unfinished: 0,
      problems: {},
      ...Object.fromEntries(
        [...kinds, 'outside', 'network'].map((kind) => [kind, []])
      ),
      read: ['packages/cite/package.json', block],
      stat: ['scripts', 'scripts/ci', block],
    })
  );
  write('packages/cite/coverage/clover.xml', '<x/>');
  resetNotes();
  const task = (source) => {
    const { status } = spawnSync(process.execPath, ['-e', source], {
      cwd: root,
      env: unitTestEnvironment({ PATH: root, HOME: root }),
    });
    write(
      '.turbo/runs/1.json',
      JSON.stringify({
        tasks: [
          {
            task: 'test',
            directory: 'packages/cite',
            cache: { status: 'MISS' },
            execution: { exitCode: status },
          },
        ],
      })
    );
    return status;
  };
  const candidate = path.join(root, '.turbo/unit-tests/candidate-0.json');
  const offer = () =>
    load('unit-test-record').offer({
      root,
      out: path.join(root, 'out'),
      state,
      env: { RECORDER: '0' },
    });
  return { root, write, task, offer, candidate };
}

test('the recorder offers a task that stayed on this computer', (t) => {
  const { task, offer, candidate } = record(t);
  assert.equal(task('process.exitCode = 0'), 0);
  offer();
  const { results } = JSON.parse(fs.readFileSync(candidate, 'utf8'));
  assert.deepEqual(Object.keys(results), ['packages/cite']);
});

test('the recorder offers nothing after a swallowed refusal', (t) => {
  const { task, offer, candidate } = record(t);
  const request = "fetch('https://service.invalid/rest').catch(() => {})";
  assert.equal(task(request), 0);
  assert.throws(offer, /Refused a connection to service\.invalid/);
  assert.equal(fs.existsSync(candidate), false);
});

test('the recorder offers nothing if the notes cannot be checked', (t) => {
  const { root, write, task, offer, candidate } = record(t);
  assert.equal(task('process.exitCode = 0'), 0);
  write(notes + '/1-0.jsonl', '{"host":');
  assert.throws(offer, SyntaxError);
  fs.rmSync(path.join(root, notes), { recursive: true });
  assert.throws(offer, /ENOENT/);
  assert.equal(fs.existsSync(candidate), false);
});
