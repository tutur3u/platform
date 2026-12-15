// Keep the normal run command local, even inside a credentialed CI step.
const { spawnSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve, sep } = require('node:path');

const { nativeToolchain } = require('./turbo-platform');

const root = resolve(__dirname, '..');

// The npm launcher can fetch a missing platform package. Select only the
// installed optional dependency belonging to this checkout's Turbo version.
function localBinary() {
  const modules = join(root, 'node_modules') + sep;
  const local = (path) => {
    const real = realpathSync(path);
    if (!real.startsWith(modules)) throw new Error('Expected local Turbo.');
    return real;
  };
  const manifest = local(join(modules, 'turbo/package.json'));
  const { version, optionalDependencies } = require(manifest);
  const expected = require('../package.json').devDependencies.turbo;
  if (expected !== version && expected !== '^' + version) {
    throw new Error('Installed Turbo does not match the checkout version.');
  }
  const os =
    { win32: 'windows', android: 'linux' }[process.platform] ??
    process.platform;
  const arch = process.arch === 'x64' ? '64' : process.arch;
  const name = `@turbo/${os}-${arch}`;
  const native = createRequire(manifest);
  const pkg = require(local(native.resolve(`${name}/package.json`)));
  if (
    pkg.name !== name ||
    pkg.version !== version ||
    optionalDependencies[name] !== version
  ) {
    throw new Error('Turbo and its native binary must match.');
  }
  return local(
    native.resolve(`${name}/bin/turbo${os === 'windows' ? '.exe' : ''}`)
  );
}

function enabled(value) {
  if (value === undefined || /^(?:false|0)$/iu.test(value)) return false;
  if (/^(?:true|1)$/iu.test(value)) return true;
  throw new Error('Invalid Turbo cache switch.');
}

function localRun(args, source) {
  const env = Object.fromEntries(
    Object.entries(source).filter(
      ([name]) =>
        !/(?:^|_)TURBO_|^VERCEL_(?:ARTIFACTS_|OIDC_TOKEN$|TOKEN$)|^TUTURUUU_NATIVE_TOOLCHAIN$/iu.test(
          name
        ) ||
        /^(?:TURBO_(?:CACHE_DIR|CONCURRENCY|SCM_BASE|SCM_HEAD|SUMMARIZE)|DOCKER_WEB_TURBO_CONCURRENCY)$/u.test(
          name
        )
    )
  );
  env.TURBO_TELEMETRY_DISABLED = '1';
  env.TUTURUUU_NATIVE_TOOLCHAIN = nativeToolchain();

  const flags = ['--skip-infer', '--no-update-notifier'];
  if (args.length === 1 && ['--version', '--help', '-h'].includes(args[0])) {
    return { env, args: [...flags, ...args] };
  }
  if (args[0] !== 'run')
    throw new Error('Expected bun turbo:local run <tasks>.');

  // Combine restrictions. Force can only write, no-cache can only read.
  // An inherited remote-only cache never implies local write permission.
  let mode = 'rw';
  function restrict(allowed) {
    mode = [...mode].filter((letter) => allowed.includes(letter)).join('');
  }
  if (source.TURBO_CACHE !== undefined) {
    const entries = source.TURBO_CACHE.split(',');
    if (
      entries.some((item) => !/^(?:remote|local):r?w?$/u.test(item)) ||
      new Set(entries.map((item) => item.split(':')[0])).size !== entries.length
    ) {
      throw new Error('Invalid TURBO_CACHE mode.');
    }
    restrict(entries.find((item) => item.startsWith('local:'))?.slice(6) ?? '');
  }
  if (enabled(source.TURBO_REMOTE_ONLY)) restrict('');
  if (enabled(source.TURBO_FORCE)) restrict('w');
  if (enabled(source.TURBO_NO_CACHE)) restrict('r');

  const forwarded = [];
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      forwarded.push(...args.slice(i));
      break;
    }
    const [flag] = arg.split('=');
    if (flag === '--cache') {
      const cache = arg === flag ? args[++i] : arg.slice(flag.length + 1);
      if (!/^local:r?w?$/u.test(cache))
        throw new Error('Expected a local cache mode.');
      restrict(cache.slice(6));
    } else if (flag === '--force') {
      if (arg === flag || enabled(arg.slice(flag.length + 1))) restrict('w');
    } else if (arg === '--no-cache') {
      restrict('r');
    } else if (flags.includes(arg) || arg === '--env-mode=strict') {
      continue;
    } else if (
      /^--(?:api|team|token|login|preflight|remote.*|cwd|root-turbo-json|env-mode|dangerously-disable-package-manager-check|experimental-otel.*)$/u.test(
        flag
      )
    ) {
      throw new Error('Unsupported option for local Turbo.');
    } else {
      forwarded.push(arg);
    }
  }
  return {
    env,
    args: [
      ...flags,
      'run',
      '--env-mode=strict',
      `--cache=local:${mode}`,
      ...forwarded,
    ],
  };
}

if (require.main === module) {
  const { args, env } = localRun(process.argv.slice(2), process.env);
  const result = spawnSync(localBinary(), args, {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

module.exports = { localBinary, localRun };
