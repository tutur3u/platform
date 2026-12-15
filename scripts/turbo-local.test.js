const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { localRun } = require('./turbo-local');
const { hashToolchain, nativeToolchain } = require('./turbo-platform');

test('the normal build command strips inherited Turbo authority and overrides', () => {
  const result = localRun(['run', 'build', '-F', '@tuturuuu/types'], {
    TURBO_BINARY_PATH: '/wrong',
    TURBO_ROOT_TURBO_JSON: 'other.json',
    TURBO_TOKEN: 'fixture',
    TURBO_TEAM: 'other',
    TURBO_API: 'https://fixture.invalid',
    TURBO_REMOTE_CACHE_SIGNATURE_KEY: 'fixture',
    TURBO_CACHE_INPUT_TOKEN: 'fixture',
    TURBO_CACHE_GHA_TOKEN: 'fixture',
    TUTURUUU_TURBO_READER_TOKEN: 'fixture',
    TUTURUUU_TURBO_SIGNATURE_KEY: 'fixture',
    OTHER_TURBO_READER_TOKEN: 'fixture',
    VERCEL_ARTIFACTS_TOKEN: 'fixture',
    TURBO_ENV_MODE: 'loose',
    TURBO_EXPERIMENTAL_OTEL_ENABLED: 'true',
    TUTURUUU_NATIVE_TOOLCHAIN: 'forged',
    TURBO_CACHE_DIR: '.turbo/private',
    CI: 'true',
    DOCKER_WEB_TURBO_CONCURRENCY: '2',
  });
  assert.deepEqual(result.env, {
    CI: 'true',
    DOCKER_WEB_TURBO_CONCURRENCY: '2',
    TURBO_CACHE_DIR: '.turbo/private',
    TURBO_TELEMETRY_DISABLED: '1',
    TUTURUUU_NATIVE_TOOLCHAIN: nativeToolchain(),
  });
  assert.deepEqual(result.args, [
    '--skip-infer',
    '--no-update-notifier',
    'run',
    '--env-mode=strict',
    '--cache=local:rw',
    'build',
    '-F',
    '@tuturuuu/types',
  ]);
});

test('explicit and inherited restrictions can only narrow local cache access', () => {
  for (const [args, env, expected] of [
    [['--force'], {}, 'w'],
    [['--no-cache'], {}, 'r'],
    [['--force', '--no-cache'], {}, ''],
    [['--cache=local:'], {}, ''],
    [['--cache', 'local:w'], {}, 'w'],
    [['--force=false'], { TURBO_FORCE: 'true' }, 'w'],
    [['--cache=local:rw'], { TURBO_CACHE: 'local:r,remote:rw' }, 'r'],
    [['--force'], { TURBO_CACHE: 'local:r' }, ''],
    [[], { TURBO_CACHE: 'remote:rw' }, ''],
    [[], { TURBO_NO_CACHE: '1' }, 'r'],
    [[], { TURBO_REMOTE_ONLY: 'true' }, ''],
  ]) {
    const result = localRun(['run', 'build', ...args], env);
    assert.deepEqual(
      result.args.filter((arg) => arg.startsWith('--cache=')),
      [`--cache=local:${expected}`]
    );
  }
});

test('invalid settings and explicit remote or loose options fail before execution', () => {
  for (const flag of [
    '--api',
    '--token=fixture',
    '--team',
    '--remote-only',
    '--remote-cache-read-only',
    '--root-turbo-json',
    '--env-mode=loose',
    '--cache=remote:rw',
    '--cache',
    '--cache=local:rw,remote:r',
    '--experimental-otel-endpoint',
    '--cwd',
    '--force=invalid',
  ]) {
    assert.throws(() => localRun(['run', 'build', flag], {}));
  }
  assert.throws(() => localRun(['link'], {}));
  for (const cache of ['local:read', 'local:r,local:w', '']) {
    assert.throws(() => localRun(['run', 'build'], { TURBO_CACHE: cache }));
  }
});

test('task arguments after the separator stay with the task', () => {
  const tail = ['--', '--force', '--cache=none', '--env-mode=loose'];
  const { args } = localRun(['run', 'test', ...tail], {});
  assert.deepEqual(args.slice(-tail.length), tail);
  assert.ok(args.includes('--cache=local:rw'));
});

test('the native key is deterministic and changes with each toolchain dimension', () => {
  const input = {
    platform: 'linux',
    arch: 'x64',
    node: '24.22.3',
    abi: '137',
    bun: '1.4.4+fixture',
  };
  const key = hashToolchain(input);
  assert.match(key, /^[0-9a-f]{64}$/u);
  assert.equal(key, hashToolchain({ ...input }));
  for (const field of Object.keys(input)) {
    assert.notEqual(key, hashToolchain({ ...input, [field]: 'different' }));
    assert.throws(() => hashToolchain({ ...input, [field]: '' }));
  }
});

test('a matching but stale native installation cannot launch a task', (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'turbo-pin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const launcher = path.join(root, 'scripts/turbo-local.js');
  fs.mkdirSync(path.dirname(launcher));
  fs.copyFileSync(require.resolve('./turbo-local'), launcher);
  fs.copyFileSync(
    require.resolve('./turbo-platform'),
    path.join(root, 'scripts/turbo-platform.js')
  );
  fs.copyFileSync(
    require.resolve('../package.json'),
    path.join(root, 'package.json')
  );
  const os =
    { win32: 'windows', android: 'linux' }[process.platform] ??
    process.platform;
  const arch = process.arch === 'x64' ? '64' : process.arch;
  const name = '@turbo/' + os + '-' + arch;
  const version = '2.11.10';
  for (const pkg of [
    { name: 'turbo', version, optionalDependencies: { [name]: version } },
    { name, version },
  ]) {
    const dir = path.join(root, 'node_modules', pkg.name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
  }
  const result = spawnSync(process.execPath, [launcher, '--version'], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
    timeout: 10000,
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Installed Turbo does not match the checkout version/u
  );
});
