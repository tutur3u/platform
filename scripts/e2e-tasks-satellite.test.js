const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const {
  buildTasksSatellite,
  createTasksSatelliteEnv,
  getTasksSatellitePortlessEnv,
  getTasksSatellitePlaywrightEnv,
  getTasksSatelliteUrl,
  resolveTasksSatelliteMode,
  shouldDiscoverTasksSatelliteFromTestList,
  shouldStartTasksSatellite,
  startTasksSatellite,
  waitForTasksSatellite,
} = require('./e2e-tasks-satellite.js');

const inheritedLocalAuth = {
  AUTH_INTERNAL_ORIGIN: 'http://127.0.0.1:7999',
  TUTURUUU_E2E_LOCAL: '1',
};

test('starts the Tasks satellite for full, focused, and explicitly enabled E2E runs', () => {
  assert.equal(shouldStartTasksSatellite([], {}), true);
  assert.equal(
    shouldStartTasksSatellite(['tasks-workspace-lifecycle.noauth.spec.ts'], {}),
    true
  );
  assert.equal(
    shouldStartTasksSatellite(
      ['workspace-invite-tasks-access.noauth.spec.ts'],
      {}
    ),
    true
  );
  assert.equal(
    shouldStartTasksSatellite(['--shard=1/4'], {
      E2E_TASKS_SATELLITE_ENABLED: '1',
    }),
    true
  );
  assert.equal(
    shouldStartTasksSatellite(['--shard=3/4'], {
      E2E_TASKS_SATELLITE_ENABLED: '0',
    }),
    false
  );
  assert.equal(
    shouldStartTasksSatellite(
      ['--shard=3/4'],
      {},
      'tasks-workspace-lifecycle.noauth.spec.ts'
    ),
    true
  );
  assert.equal(
    shouldStartTasksSatellite(
      ['--shard=3/4'],
      {},
      'workspace-invite-tasks-access.noauth.spec.ts'
    ),
    true
  );
  assert.equal(
    shouldStartTasksSatellite(['--shard=1/4'], {}, 'auth.spec.ts'),
    false
  );
});

test('discovers sharded Tasks lifecycle ownership without forcing every shard', () => {
  assert.equal(
    shouldDiscoverTasksSatelliteFromTestList(['--shard=1/4'], {}),
    true
  );
  assert.equal(
    shouldDiscoverTasksSatelliteFromTestList(
      ['tasks-workspace-lifecycle.noauth.spec.ts'],
      {}
    ),
    false
  );
  assert.equal(
    shouldDiscoverTasksSatelliteFromTestList(
      ['workspace-invite-tasks-access.noauth.spec.ts'],
      {}
    ),
    false
  );
  assert.equal(
    shouldDiscoverTasksSatelliteFromTestList(['--shard=1/4'], {
      E2E_TASKS_SATELLITE_ENABLED: '1',
    }),
    false
  );
  assert.equal(
    shouldDiscoverTasksSatelliteFromTestList(['--shard=1/4'], {
      E2E_TASKS_SATELLITE_ENABLED: '0',
    }),
    false
  );
});

test('serves the Tasks production build unless dev is selected', () => {
  assert.equal(resolveTasksSatelliteMode({}), 'production');
  assert.equal(resolveTasksSatelliteMode({ CI: 'true' }), 'production');
  assert.equal(
    resolveTasksSatelliteMode({
      CI: 'true',
      E2E_TASKS_SATELLITE_MODE: 'dev',
    }),
    'dev'
  );
  assert.equal(
    resolveTasksSatelliteMode({
      E2E_TASKS_SATELLITE_MODE: 'production',
    }),
    'production'
  );
  for (const mode of ['prod', '']) {
    assert.throws(
      () => resolveTasksSatelliteMode({ E2E_TASKS_SATELLITE_MODE: mode }),
      /E2E_TASKS_SATELLITE_MODE/u
    );
  }
});

test('builds dependencies before the production app and skips the app build in dev', async () => {
  const dependencyArgs = [
    'turbo:local',
    'run',
    'build',
    '--filter=@tuturuuu/tasks^...',
  ];
  const buildInputs = {
    BASE_URL: 'https://tuturuuu.localhost:1356',
    E2E_TASKS_SATELLITE_MODE: 'production',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'fixture-publishable-key',
    PORTLESS_PORT: '1356',
  };
  const env = { ...buildInputs, ...inheritedLocalAuth };
  const calls = [];
  const runCommand = async (command, args, options) => {
    calls.push({ command, args, ...options });
  };
  await buildTasksSatellite({ env, rootDir: '/repo', runCommand });

  assert.deepEqual(calls, [
    { command: 'bun', args: dependencyArgs, cwd: '/repo', env: buildInputs },
    {
      command: 'bun',
      args: ['run', 'build'],
      cwd: '/repo/apps/tasks',
      env: createTasksSatelliteEnv(buildInputs),
    },
  ]);
  const buildEnv = calls[1].env;
  assert.equal(buildEnv.NODE_ENV, 'production');
  assert.equal(buildEnv.NODE_TLS_REJECT_UNAUTHORIZED, '1');
  assert.equal(
    buildEnv.NEXT_PUBLIC_APP_URL,
    'https://tasks.tuturuuu.localhost:1356'
  );
  assert.equal(
    buildEnv.NEXT_PUBLIC_TASKS_APP_URL,
    buildEnv.NEXT_PUBLIC_APP_URL
  );
  assert.equal(buildEnv.NEXT_PUBLIC_WEB_APP_URL, env.BASE_URL);
  assert.equal(buildEnv.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:8001');
  assert.equal(
    buildEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
  assert.equal(
    buildEnv.CALENDAR_APP_URL,
    'https://calendar.tuturuuu.localhost:1356'
  );

  calls.length = 0;
  const devInputs = { ...buildInputs, E2E_TASKS_SATELLITE_MODE: 'dev' };
  const devEnv = { ...devInputs, ...inheritedLocalAuth };
  await buildTasksSatellite({ env: devEnv, rootDir: '/repo', runCommand });
  assert.deepEqual(calls, [
    { command: 'bun', args: dependencyArgs, cwd: '/repo', env: devInputs },
  ]);
});

test('does not build the Tasks app when its dependencies fail to build', async () => {
  const calls = [];
  await assert.rejects(
    buildTasksSatellite({
      env: { E2E_TASKS_SATELLITE_MODE: 'production' },
      async runCommand(_command, args) {
        calls.push(args);
        throw new Error('dependency build failed');
      },
    }),
    /dependency build failed/u
  );
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('--filter=@tuturuuu/tasks^...'));
});

test('builds host-safe Tasks runtime and Portless environments', () => {
  const env = {
    ...inheritedLocalAuth,
    BASE_URL: 'https://tuturuuu.localhost:1355',
    DOCKER_WEB_PROXY_HOST_PORT: '7803',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:8001',
    PORTLESS_PORT: '1355',
  };
  const runtime = createTasksSatelliteEnv(env);
  const portless = getTasksSatellitePortlessEnv(env);
  const playwright = getTasksSatellitePlaywrightEnv(env);

  assert.equal(
    getTasksSatelliteUrl(env),
    'https://tasks.tuturuuu.localhost:1355'
  );
  assert.equal(runtime.BASE_URL, 'https://tasks.tuturuuu.localhost:1355');
  assert.equal(runtime.TTR_URL, 'https://tuturuuu.localhost:1355');
  assert.equal(runtime.INTERNAL_WEB_API_ORIGIN, 'http://127.0.0.1:7803');
  assert.equal(runtime.SUPABASE_SERVER_URL, 'http://127.0.0.1:8001');
  assert.equal(runtime.UPSTASH_REDIS_REST_URL, 'http://127.0.0.1:8079');
  assert.equal(portless.PORTLESS_ROUTE_NAME, 'tasks.tuturuuu');
  assert.equal(portless.DOCKER_WEB_PROXY_HOST_PORT, '7809');
  assert.equal(
    playwright.TASKS_BASE_URL,
    'https://tasks.tuturuuu.localhost:1355'
  );
  for (const key of Object.keys(inheritedLocalAuth)) {
    for (const childEnv of [runtime, portless, playwright])
      assert.equal(Object.hasOwn(childEnv, key), false);
    assert.equal(env[key], inheritedLocalAuth[key]);
  }
});

function captureTasksSatellite(env) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.kill = () => true;
  const calls = [];
  const closedFds = [];
  const runtime = startTasksSatellite({
    env,
    fsImpl: {
      closeSync(fd) {
        closedFds.push(fd);
      },
      mkdirSync() {},
      openSync() {
        return 42;
      },
    },
    rootDir: '/repo',
    spawnImpl(command, args, options) {
      calls.push({ args, command, options });
      return child;
    },
  });
  return { calls, child, closedFds, runtime };
}

test('starts the Tasks production server with the build env and the Portless CA', () => {
  const env = {
    ...inheritedLocalAuth,
    CI: 'true',
    E2E_TASKS_SATELLITE_MODE: 'production',
    NODE_TLS_REJECT_UNAUTHORIZED: '0',
    PORTLESS_PORT: '1355',
    PORTLESS_STATE_DIR: '/fixture/portless',
  };
  const { calls } = captureTasksSatellite(env);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'bun');
  assert.deepEqual(calls[0].args, ['run', 'start', '-p', '7809']);
  assert.equal(calls[0].options.cwd, '/repo/apps/tasks');
  assert.deepEqual(calls[0].options.env, {
    ...createTasksSatelliteEnv(env),
    AUTH_INTERNAL_ORIGIN: 'http://127.0.0.1:7809',
    NODE_EXTRA_CA_CERTS: '/fixture/portless/ca.pem',
    NODE_TLS_REJECT_UNAUTHORIZED: '1',
    TUTURUUU_E2E_LOCAL: '1',
  });
});

test('starts the Tasks dev server and reports an early exit during readiness', async () => {
  const { calls, child, closedFds, runtime } = captureTasksSatellite({
    ...inheritedLocalAuth,
    CI: 'true',
    E2E_TASKS_SATELLITE_MODE: 'dev',
    PORTLESS_PORT: '1355',
  });
  assert.equal(calls[0].command, 'bun');
  assert.deepEqual(calls[0].args, ['run', 'dev:app']);
  assert.equal(calls[0].options.cwd, '/repo/apps/tasks');
  assert.equal(calls[0].options.env.PORT, '7809');
  assert.equal(calls[0].options.env.AUTH_INTERNAL_ORIGIN, undefined);
  assert.equal(calls[0].options.env.TUTURUUU_E2E_LOCAL, undefined);
  assert.equal(calls[0].options.env.NODE_ENV, 'development');
  assert.equal(calls[0].options.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  assert.deepEqual(calls[0].options.stdio, ['ignore', 42, 42]);
  assert.deepEqual(closedFds, [42]);

  const readiness = waitForTasksSatellite(runtime, () => new Promise(() => {}));
  child.emit('exit', 1, null);
  await assert.rejects(readiness, /stopped before it became ready.*exit=1/u);
});
