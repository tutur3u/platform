// Run after installing the pinned CLI. Use a fresh repository so only the
// exported snapshot can supply a warm hit.
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pack, restore } = require('./turbo-snapshot');

const cli = path.resolve('node_modules/.bin/turbo');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prove-turbo-'));
const cwd = path.join(root, 'repo');
const cache = path.join(cwd, '.turbo/cache');
const archive = path.join(root, 'archive');
const env = {
  HOME: root,
  PATH: process.env.PATH,
  CI: 'true',
  TURBO_TELEMETRY_DISABLED: '1',
  NO_COLOR: '1',
};
const write = (name, body) => fs.writeFileSync(path.join(cwd, name), body);
function run(label, expected) {
  const start = performance.now();
  const output = execFileSync(
    cli,
    ['run', 'test', '--cache=local:rw', '--output-logs=hash-only'],
    { cwd, env, encoding: 'utf8', timeout: 30000 }
  );
  const elapsed = Math.round(performance.now() - start);
  const summary = /Cached:\s+(\d+) cached,\s+(\d+) total/.exec(output);
  assert.ok(summary, output);
  assert.equal(Number(summary[1]), expected, output);
  assert.equal(Number(summary[2]), 1);
  assert.equal(
    fs.readFileSync(path.join(cwd, 'result.txt'), 'utf8'),
    fs.readFileSync(path.join(cwd, 'input.txt'), 'utf8')
  );
  console.log(
    label + ' ' + summary[1] + '/' + summary[2] + ' hits in ' + elapsed + ' ms'
  );
}
async function prove() {
  fs.mkdirSync(cwd);
  fs.mkdirSync(archive);
  const pkg = {
    name: 'snapshot-proof',
    version: '1.0.0',
    private: true,
    packageManager: 'npm@10.9.2',
    scripts: { test: 'node copy.js' },
  };
  write('package.json', JSON.stringify(pkg));
  write(
    'package-lock.json',
    JSON.stringify({
      name: pkg.name,
      version: pkg.version,
      lockfileVersion: 3,
      packages: { '': { name: pkg.name, version: pkg.version } },
    })
  );
  write(
    'turbo.json',
    JSON.stringify({
      tasks: {
        test: { inputs: ['input.txt', 'copy.js'], outputs: ['result.txt'] },
      },
    })
  );
  write('copy.js', "require('node:fs').copyFileSync('input.txt','result.txt')");
  write('input.txt', 'first');
  write('.gitignore', '.turbo/\nresult.txt\n');
  execFileSync('git', ['init', '-q'], { cwd, env });
  execFileSync('git', ['add', '.'], { cwd, env });
  run('cold', 0);
  const { publicKey, privateKey: key } = generateKeyPairSync('ed25519');
  const options = { family: 'type-check', scope: 'main', code: 'proof' };
  assert.equal(pack({ ...options, source: cache, target: archive, key }), true);
  const clear = () => {
    fs.rmSync(path.join(cwd, '.turbo'), { recursive: true, force: true });
    fs.unlinkSync(path.join(cwd, 'result.txt'));
  };
  clear();
  const load = () =>
    restore({ ...options, source: archive, target: cache, publicKey });
  load();
  run('restored', 1);
  clear();
  load();
  write('input.txt', 'changed');
  run('changed', 0);
  clear();
  // Repeat the original input. Any surviving entry would yield a false hit.
  write('input.txt', 'first');
  const { transfer } = require('./turbo-snapshot-transfer');
  const { readBounded } = require('./turbo-snapshot-store');
  const repo = 'tutur3u/platform';
  const event = { repository: { full_name: repo } };
  const request = {
    GITHUB_REPOSITORY: repo,
    GITHUB_WORKFLOW_REF:
      repo + '/.github/workflows/type-check.yaml@refs/heads/main',
    GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_ACTOR: 'fixture',
    GITHUB_TRIGGERING_ACTOR: 'fixture',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_RUN_NUMBER: '1',
    RUNNER_ENVIRONMENT: 'github-hosted',
    SNAPSHOT_START_UTC: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    SNAPSHOT_FIRST_RUN: '1',
    SNAPSHOT_FAMILY: options.family,
    SNAPSHOT_PUBLIC_KEY: publicKey,
    SNAPSHOT_METHOD: 'GET',
    SNAPSHOT_TRANSFER: 'enabled',
    SNAPSHOT_ACCESS_ID: 'fixture',
    SNAPSHOT_ACCESS_SECRET: 'fixture',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://run.actions.githubusercontent.com/',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture',
  };
  for (const [label, send] of [
    ['full budget', async () => new Response(null, { status: 404 })],
    [
      'unreachable',
      async () => {
        throw new Error('offline');
      },
    ],
  ]) {
    const respond = async (url) => {
      const target = new URL(url);
      if (target.origin === 'https://run.actions.githubusercontent.com') {
        assert.equal(
          target.searchParams.get('audience'),
          'https://cache.tuturuuu.com'
        );
        return Response.json({ value: 'head.body.signature' });
      }
      assert.equal(
        url,
        'https://cache.tuturuuu.com/v1/snapshots/' + options.family
      );
      return send();
    };
    const result = transfer(request, event, respond, cache);
    if (label === 'unreachable') await assert.rejects(result, /offline/);
    else assert.equal(await result, false);
    run(label, 0);
    clear();
  }
  await assert.rejects(readBounded(new Response('oversize'), 4), /too large/);
  run('oversized stream', 0);
  clear();
  const inputs = { ...options, source: archive, target: cache, publicKey };
  assert.throws(
    () => restore({ ...inputs, expandedLimit: 1024 }),
    /Incomplete snapshot/
  );
  run('expansion limit', 0);
  clear();
  assert.throws(
    () =>
      restore({
        ...inputs,
        publicKey: generateKeyPairSync('ed25519').publicKey,
      }),
    /Invalid snapshot signature/
  );
  run('wrong signature', 0);
  clear();
  fs.mkdirSync(cache, { recursive: true });
  const remove = fs.rmSync;
  try {
    fs.rmSync = (name, flags) => {
      if (name.startsWith(cache + '-staged-'))
        throw new Error('cleanup failed');
      return remove(name, flags);
    };
    assert.throws(load, /cleanup failed/);
  } finally {
    fs.rmSync = remove;
  }
  run('failed cleanup', 0);
  clear();
  fs.writeFileSync(path.join(archive, 'index.json'), '{}');
  assert.throws(load);
  run('damaged archive', 0);
}
prove().finally(() => fs.rmSync(root, { recursive: true, force: true }));
