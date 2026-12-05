const { spawn } = require('node:child_process');
const {
  signalOwnedProcess,
  registerOwnedRuntime,
  releaseOwnedRuntime,
  waitForOwnedExit,
} = require('./e2e-owned-process-group');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const TASKS_DIR = path.join(ROOT_DIR, 'apps', 'tasks');
const TASKS_PORT = '7809';
const TASKS_ROUTE_NAME = 'tasks.tuturuuu';
const TASKS_E2E_SPECS = Object.freeze([
  'tasks-workspace-lifecycle.noauth.spec.ts',
  'workspace-invite-tasks-access.noauth.spec.ts',
]);
const TASKS_LIFECYCLE_SPEC = TASKS_E2E_SPECS[0];
const TASKS_HOST_REDIS_REST_URL = 'http://127.0.0.1:8079';
const DEFAULT_LOG_PATH = path.join(
  ROOT_DIR,
  'tmp',
  'e2e-diagnostics',
  'tasks-satellite.log'
);

function isTruthy(value) {
  return /^(1|true|yes|on)$/iu.test(String(value ?? '').trim());
}

function isFalsy(value) {
  return /^(0|false|no|off)$/iu.test(String(value ?? '').trim());
}

function shouldStartTasksSatellite(
  playwrightArgs = [],
  env = process.env,
  playwrightTestList = ''
) {
  if (isFalsy(env.E2E_TASKS_SATELLITE_ENABLED)) return false;
  if (isTruthy(env.E2E_TASKS_SATELLITE_ENABLED)) return true;
  if (playwrightArgs.length === 0) return true;

  return TASKS_E2E_SPECS.some(
    (spec) =>
      playwrightArgs.some((arg) => String(arg).includes(spec)) ||
      String(playwrightTestList).includes(spec)
  );
}

function shouldDiscoverTasksSatelliteFromTestList(
  playwrightArgs = [],
  env = process.env
) {
  if (
    isFalsy(env.E2E_TASKS_SATELLITE_ENABLED) ||
    isTruthy(env.E2E_TASKS_SATELLITE_ENABLED) ||
    playwrightArgs.length === 0
  ) {
    return false;
  }

  return !TASKS_E2E_SPECS.some((spec) =>
    playwrightArgs.some((arg) => String(arg).includes(spec))
  );
}

function resolveTasksSatelliteMode(env = process.env) {
  // The fixture serves a production build; dev remains an explicit fallback.
  const mode = env.E2E_TASKS_SATELLITE_MODE ?? 'production';
  if (mode === 'production' || mode === 'dev') return mode;
  throw new Error('E2E_TASKS_SATELLITE_MODE must be dev or production');
}

function getPortlessSatelliteUrl(routeName, env) {
  const portlessPort = String(env.PORTLESS_PORT || '1355').trim();
  return `https://${routeName}.localhost:${portlessPort}`;
}

function getTasksSatelliteUrl(env = process.env) {
  return getPortlessSatelliteUrl(TASKS_ROUTE_NAME, env);
}

function withoutLocalAuthOverride(env) {
  const childEnv = { ...env };
  delete childEnv.AUTH_INTERNAL_ORIGIN;
  delete childEnv.TUTURUUU_E2E_LOCAL;
  return childEnv;
}

function getTasksSatellitePortlessEnv(env = process.env) {
  return {
    ...withoutLocalAuthOverride(env),
    DOCKER_WEB_FRONTEND: 'next',
    DOCKER_WEB_PROXY_HOST_PORT: TASKS_PORT,
    PORTLESS_ROUTE_NAME: TASKS_ROUTE_NAME,
  };
}

function getTasksSatellitePlaywrightEnv(env = process.env) {
  return {
    ...withoutLocalAuthOverride(env),
    TASKS_BASE_URL: getTasksSatelliteUrl(env),
  };
}

function createTasksSatelliteEnv(env = process.env) {
  const production = resolveTasksSatelliteMode(env) === 'production';
  const tasksUrl = getTasksSatelliteUrl(env);
  const webUrl = env.BASE_URL || 'https://tuturuuu.localhost:1355';
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:8001';
  const webProxyPort = env.DOCKER_WEB_PROXY_HOST_PORT || '7803';

  return {
    ...withoutLocalAuthOverride(env),
    BASE_URL: tasksUrl,
    ...(production && {
      CALENDAR_APP_URL:
        env.CALENDAR_APP_URL ||
        env.NEXT_PUBLIC_CALENDAR_APP_URL ||
        getPortlessSatelliteUrl('calendar.tuturuuu', env),
    }),
    DOCKER_INTERNAL_SUPABASE_URL: supabaseUrl,
    INTERNAL_WEB_API_ORIGIN: `http://127.0.0.1:${webProxyPort}`,
    NEXT_PUBLIC_APP_URL: tasksUrl,
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_TASKS_APP_URL: tasksUrl,
    NEXT_PUBLIC_WEB_APP_URL: webUrl,
    NODE_ENV: production ? 'production' : 'development',
    NODE_TLS_REJECT_UNAUTHORIZED: production ? '1' : '0',
    PORT: TASKS_PORT,
    PORTLESS_URL: tasksUrl,
    SUPABASE_SERVER_URL: supabaseUrl,
    SUPABASE_URL: supabaseUrl,
    TASKS_APP_URL: tasksUrl,
    TTR_URL: webUrl,
    UPSTASH_REDIS_REST_URL:
      env.E2E_TASKS_UPSTASH_REDIS_REST_URL || TASKS_HOST_REDIS_REST_URL,
    WEB_APP_URL: webUrl,
  };
}

async function buildTasksSatellite({
  env = process.env,
  rootDir = ROOT_DIR,
  runCommand,
}) {
  const tasksEnv = createTasksSatelliteEnv(env);
  await runCommand(
    'bun',
    ['turbo:local', 'run', 'build', '--filter=@tuturuuu/tasks^...'],
    { cwd: rootDir, env: withoutLocalAuthOverride(env) }
  );
  if (tasksEnv.NODE_ENV === 'production') {
    await runCommand('bun', ['run', 'build'], {
      cwd: path.join(rootDir, 'apps', 'tasks'),
      env: tasksEnv,
    });
  }
}

function startTasksSatellite(options = {}) {
  const env = options.env ?? process.env;
  const fsImpl = options.fsImpl ?? fs;
  const logPath = options.logPath ?? DEFAULT_LOG_PATH;
  const rootDir = options.rootDir ?? ROOT_DIR;
  const spawnImpl = options.spawnImpl ?? spawn;
  const tasksDir = path.join(rootDir, 'apps', 'tasks');
  const tasksEnv = createTasksSatelliteEnv(env);
  const production = tasksEnv.NODE_ENV === 'production';
  const args = production
    ? ['run', 'start', '-p', TASKS_PORT]
    : ['run', 'dev:app'];

  if (production) {
    tasksEnv.AUTH_INTERNAL_ORIGIN = `http://127.0.0.1:${TASKS_PORT}`;
    tasksEnv.TUTURUUU_E2E_LOCAL = '1';
    // The central Web route starts Portless before this fixture launches.
    const stateDir =
      env.PORTLESS_STATE_DIR || path.join(os.homedir(), '.portless');
    tasksEnv.NODE_EXTRA_CA_CERTS = path.join(stateDir, 'ca.pem');
  }

  fsImpl.mkdirSync(path.dirname(logPath), { recursive: true });
  const logFd = fsImpl.openSync(logPath, 'w');
  let child;
  try {
    child = spawnImpl('bun', args, {
      detached: process.platform !== 'win32',
      cwd: tasksDir,
      env: tasksEnv,
      stdio: ['ignore', logFd, logFd],
    });
  } finally {
    fsImpl.closeSync(logFd);
  }
  const exitPromise = new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  return registerOwnedRuntime({
    child,
    processGroup: process.platform !== 'win32',
    exitPromise,
    logPath,
    url: getTasksSatelliteUrl(env),
  });
}

async function waitForTasksSatellite(runtime, waitForUrl) {
  const result = await Promise.race([
    waitForUrl(`${runtime.url}/login`).then(() => ({ ready: true })),
    runtime.exitPromise.then((exit) => ({ exit })),
  ]);

  if (result.ready) return;

  const detail = result.exit.error
    ? result.exit.error.message
    : `exit=${result.exit.signal ?? result.exit.code ?? 'unknown'}`;
  throw new Error(`Tasks satellite stopped before it became ready: ${detail}`);
}

async function stopTasksSatellite(runtime, options = {}) {
  if (!runtime) return;
  if (runtime.child.exitCode != null) {
    if (runtime.processGroup)
      signalOwnedProcess(runtime, 'SIGKILL', options.kill);
    releaseOwnedRuntime(runtime);
    return;
  }

  signalOwnedProcess(runtime, 'SIGTERM', options.kill);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const stopped = await waitForOwnedExit(runtime, timeoutMs);

  if (runtime.processGroup || (!stopped && runtime.child.exitCode == null)) {
    signalOwnedProcess(runtime, 'SIGKILL', options.kill);
    if (!stopped && !(await waitForOwnedExit(runtime, timeoutMs)))
      throw new Error('Owned E2E fixture did not exit after termination');
  }
  releaseOwnedRuntime(runtime);
}

function printTasksSatelliteLog(runtime, output = process.stderr) {
  const logPath = runtime?.logPath ?? DEFAULT_LOG_PATH;
  if (!fs.existsSync(logPath)) return;

  const lines = fs.readFileSync(logPath, 'utf8').trimEnd().split(/\r?\n/u);
  output.write('[e2e-diagnostics] Tasks satellite log (last 200 lines)\n');
  output.write(`${lines.slice(-200).join('\n')}\n`);
}

module.exports = {
  buildTasksSatellite,
  createTasksSatelliteEnv,
  DEFAULT_LOG_PATH,
  getTasksSatellitePortlessEnv,
  getTasksSatellitePlaywrightEnv,
  getTasksSatelliteUrl,
  printTasksSatelliteLog,
  resolveTasksSatelliteMode,
  shouldDiscoverTasksSatelliteFromTestList,
  shouldStartTasksSatellite,
  startTasksSatellite,
  stopTasksSatellite,
  TASKS_DIR,
  TASKS_E2E_SPECS,
  TASKS_HOST_REDIS_REST_URL,
  TASKS_LIFECYCLE_SPEC,
  TASKS_PORT,
  TASKS_ROUTE_NAME,
  waitForTasksSatellite,
};
