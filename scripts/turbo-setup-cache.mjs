// A single setup task. Remote access needs a protected first-party job and the
// signed inputs of the existing cache action. The root turbo.json keeps remote
// caching disabled for every other command; the workflow is the switch.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { localBinary, localRun } from './turbo-local.js';
import { nativeToolchain } from './turbo-platform.js';

const root = resolve(import.meta.dirname, '..');
const workspace = '@tuturuuu/types';
const task = workspace + '#build';
const api = 'https://turbo-cache.tuturuuu.com';
const workflow =
  'tutur3u/platform/.github/workflows/turbo-unit-tests.yaml@refs/heads/main';
const version = '2.11.14';
const flags = [
  'build',
  '--filter=' + workspace,
  '--only',
  '--concurrency=1',
  '--summarize',
  '--output-logs=errors-only',
];

function check(ok) {
  if (!ok) throw new Error('Setup cache precondition or evidence failed.');
}

export function access(args, env, config) {
  if (!args.length) return 'local';
  check(args.length === 1 && ['--seed', '--restore'].includes(args[0]));
  check(
    [true, undefined].includes(config.remoteCache?.signature) &&
      env.CI === 'true' &&
      env.GITHUB_ACTIONS === 'true' &&
      env.GITHUB_SERVER_URL === 'https://github.com' &&
      env.GITHUB_REPOSITORY === 'tutur3u/platform' &&
      env.GITHUB_JOB === 'test-shards' &&
      env.GITHUB_WORKFLOW_REF === workflow &&
      env.GITHUB_REF === 'refs/heads/main' &&
      !env.GITHUB_HEAD_REF &&
      !env.GITHUB_BASE_REF &&
      ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) &&
      /^[0-9a-f]{40}$/u.test(env.GITHUB_SHA ?? '') &&
      env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA &&
      [env.GITHUB_ACTOR, env.GITHUB_TRIGGERING_ACTOR].every(
        (actor) => actor && actor.toLowerCase() !== 'dependabot[bot]'
      )
  );
  check(
    env.TURBO_API === api &&
      env.TURBO_TEAM === 'tuturuuu' &&
      env.TURBO_CACHE_REQUIRE_SIGNATURE === 'true' &&
      /^[\x21-\x7e]{32,512}$/u.test(env.TURBO_TOKEN ?? '') &&
      /^[\x21-\x7e]{32,}$/u.test(env.TURBO_REMOTE_CACHE_SIGNATURE_KEY ?? '')
  );
  // Don't turn an inherited restriction into a broader capability.
  check(
    !Object.keys(env).some((name) =>
      /^TURBO_(?:CACHE|CACHE_DIR|FORCE|NO_CACHE|REMOTE_ONLY|REMOTE_CACHE_READ_ONLY|DRY_RUN|TEAMID|BINARY_PATH|ENV_MODE|PREFLIGHT)$/iu.test(
        name
      )
    )
  );
  return args[0] === '--seed' ? 'seed' : 'restore';
}

// A cache miss built the task. It does not prove an upload succeeded.
export function classify(mode, summary) {
  check(
    summary.turboVersion === version &&
      Array.isArray(summary.tasks) &&
      summary.tasks.length === 1 &&
      (summary.execution?.failed ?? 0) === 0 &&
      (summary.execution?.exitCode ?? 0) === 0
  );
  const item = summary.tasks[0];
  check(
    item.taskId === task &&
      /^[a-f0-9]{16}$/u.test(item.hash ?? '') &&
      (item.execution?.exitCode ?? 0) === 0
  );
  const { status, local, remote, source } = item.cache;
  let result;
  if (
    status === 'MISS' &&
    local === false &&
    remote === false &&
    source == null
  ) {
    result = 'built';
  } else if (
    status === 'HIT' &&
    local === true &&
    remote === false &&
    source === 'LOCAL'
  ) {
    result = 'local-hit';
  } else if (
    status === 'HIT' &&
    local === false &&
    remote === true &&
    source === 'REMOTE'
  ) {
    result = 'downloaded';
  }
  check(
    (mode === 'local' && ['local-hit', 'built'].includes(result)) ||
      (mode === 'seed' && ['downloaded', 'built'].includes(result)) ||
      (mode === 'restore' && result === 'downloaded')
  );
  return { task, hash: item.hash, result };
}

function readJSON(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Open each path once without following a final symlink, then check and read
// through that descriptor, so the checked object is the object read.
function withNoFollow(path, flags, use) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | flags);
  try {
    return use(fd, fstatSync(fd));
  } finally {
    closeSync(fd);
  }
}

export function outputs(dist) {
  const entries = withNoFollow(dist, constants.O_DIRECTORY, (_, stat) => {
    check(stat.isDirectory());
    return readdirSync(dist, { recursive: true }).sort();
  });
  check(entries.includes('index.js') && entries.includes('index.d.ts'));
  const digest = createHash('sha256');
  for (const name of entries) {
    withNoFollow(join(dist, name), 0, (fd, stat) => {
      if (stat.isDirectory()) return;
      check(stat.isFile());
      digest.update(JSON.stringify([name, stat.size])).update(readFileSync(fd));
    });
  }
  return digest.digest('hex');
}

function signedRun(mode, source, config, dir) {
  const path = join(dir, 'turbo.json');
  writeFileSync(
    path,
    JSON.stringify({
      ...config,
      // Strict mode alone still forwards built-in Turbo fields to scripts.
      globalPassThroughEnv: ['!TURBO_*'],
      tasks: {
        build: { ...config.tasks.build, passThroughEnv: ['!TURBO_*'] },
      },
      remoteCache: { enabled: true, signature: true },
      futureFlags: { ...config.futureFlags, longerSignatureKey: true },
    }),
    { flag: 'wx', mode: 0o600 }
  );
  return {
    args: [
      '--skip-infer',
      '--no-update-notifier',
      'run',
      '--env-mode=strict',
      mode === 'seed' ? '--cache=remote:rw' : '--cache=remote:r',
      ...flags,
    ],
    // Ignore caller profiles, config paths and inherited transport overrides.
    env: {
      CI: 'true',
      PATH: source.PATH,
      HOME: dir,
      TMPDIR: dir,
      XDG_CONFIG_HOME: dir,
      XDG_CACHE_HOME: dir,
      TURBO_API: api,
      TURBO_TEAM: 'tuturuuu',
      TURBO_TOKEN: source.TURBO_TOKEN,
      TURBO_REMOTE_CACHE_SIGNATURE_KEY: source.TURBO_REMOTE_CACHE_SIGNATURE_KEY,
      TURBO_ROOT_TURBO_JSON: path,
      TURBO_TELEMETRY_DISABLED: '1',
      TURBO_NO_UPDATE_NOTIFIER: '1',
      TUTURUUU_NATIVE_TOOLCHAIN: nativeToolchain(),
    },
  };
}

export async function runSetup(args, source, launch = promisify(execFile)) {
  const config = readJSON(join(root, 'turbo.json'));
  const mode = access(args, source, config);
  const pkg = join(root, 'packages/types');
  const dist = join(pkg, 'dist');
  const runs = join(root, '.turbo/runs');
  const summaries = () => {
    try {
      return readdirSync(runs).filter((x) => x.endsWith('.json'));
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
  };
  const before = new Set(summaries());
  check(
    readJSON(join(root, 'package.json')).name === 'tutur3u' &&
      readJSON(join(pkg, 'package.json')).name === workspace &&
      realpathSync(pkg) === pkg
  );
  const binary = localBinary();
  if (mode !== 'local') {
    check(
      !existsSync(join(root, '.turbo/config.json')) &&
        !existsSync(dist) &&
        readJSON(join(root, 'node_modules/turbo/package.json')).version ===
          version
    );
  }
  const dir = mode === 'local' ? null : mkdtempSync(join(tmpdir(), 'setup-'));
  try {
    const run = dir
      ? signedRun(mode, source, config, dir)
      : localRun(['run', ...flags], source);
    await launch(binary, run.args, { cwd: root, env: run.env });
    const fresh = summaries().filter((file) => !before.has(file));
    check(fresh.length === 1);
    const summary = readJSON(join(runs, fresh[0]));
    check(summary.id + '.json' === fresh[0]);
    return { ...classify(mode, summary), outputSha256: outputs(dist) };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(await runSetup(process.argv.slice(2), process.env))
    );
  } catch {
    // Suppress native output and process data on errors.
    const restore = process.argv[2] === '--restore';
    console.error(
      JSON.stringify({ result: restore ? 'restore-error' : 'setup-error' })
    );
    process.exitCode = 1;
  }
}
