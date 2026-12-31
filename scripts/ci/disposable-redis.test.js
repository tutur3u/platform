const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const {
  REDIS_DIGEST,
  REDIS_IMAGE,
  REDIS_IMAGE_SOURCES,
  assertPinnedImageRef,
  assertPinnedRedisSources,
  pullPinnedRedis,
  withDisposableRedis,
} = require('./disposable-redis.js');
const { testProcessBudget } = require('./test-process-budget.js');

const root = path.resolve(__dirname, '../..');
const web = ['@tuturuuu/web'];
const ci = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };
const id = 'a'.repeat(64);

function fixture(overrides = {}) {
  const calls = [];
  const logs = [];
  const signals = new EventEmitter();
  const docker = async (args) => {
    calls.push(args);
    if (args[0] === 'port') return { stdout: '127.0.0.1:32123\n' };
    if (args[0] === 'exec') return { stdout: 'PONG\n' };
    if (args[0] === 'container') return { stdout: id };
    return { stdout: '' };
  };
  return {
    calls,
    logs,
    signals,
    options: {
      packages: web,
      env: ci,
      platform: 'linux',
      docker,
      sleep: async () => {},
      signals,
      log: (line) => logs.push(line),
      run: async () => 0,
      ...overrides,
    },
  };
}

test('web CI provisions the pinned image and supplies only its loopback endpoint', async () => {
  let supplied;
  const f = fixture({
    env: {
      ...ci,
      REDIS_URL: 'https://production.invalid',
      LIVE_MINT_TEST_REDIS_SOCKET: '/foreign.sock',
    },
    run: async (env) => {
      supplied = env;
      return 7;
    },
  });
  assert.equal(await withDisposableRedis(f.options), 7);
  assert.deepEqual(f.calls[0], ['pull', REDIS_IMAGE]);
  assert.match(REDIS_IMAGE, /^docker\.io\/library\/redis@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(f.logs, [
    `disposable-redis: pulled pinned image from docker.io (${REDIS_IMAGE})`,
  ]);
  const create = f.calls.find((args) => args[0] === 'create');
  for (const value of [
    '64m',
    '0.5',
    '64',
    'ALL',
    'no-new-privileges',
    '--read-only',
    '127.0.0.1::6379',
    '16mb',
    'noeviction',
  ]) {
    assert.ok(create.includes(value), value);
  }
  assert.deepEqual(create.slice(-8), [
    '--save',
    '',
    '--appendonly',
    'no',
    '--maxmemory',
    '16mb',
    '--maxmemory-policy',
    'noeviction',
  ]);
  assert.equal(supplied.LIVE_MINT_TEST_REDIS_DISPOSABLE, '1');
  assert.equal(supplied.LIVE_MINT_TEST_REDIS_PORT, '32123');
  assert.equal(supplied.LIVE_MINT_TEST_REDIS_SOCKET, undefined);
  assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
  const cleanup = f.calls.find((args) => args[0] === 'container');
  const name = create[create.indexOf('--name') + 1];
  const label = create[create.indexOf('--label') + 1];
  assert.ok(cleanup.includes(`name=^/${name}$`));
  assert.ok(cleanup.includes(`label=${label}`));
  assert.equal(f.signals.listenerCount('SIGTERM'), 0);
});

test('transient registry errors retry the same pinned pull before creating Redis', async () => {
  const pauses = [];
  let pulls = 0;
  const f = fixture({ sleep: async (ms) => pauses.push(ms) });
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    if (args[0] === 'pull' && ++pulls < 3) {
      throw Object.assign(new Error('docker pull failed'), {
        stderr:
          'failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: 504 Gateway Timeout',
      });
    }
    return result;
  };

  assert.equal(await withDisposableRedis(f.options), 0);
  assert.deepEqual(f.calls.slice(0, 3), Array(3).fill(['pull', REDIS_IMAGE]));
  assert.deepEqual(pauses, [1_000, 3_000]);
  assert.equal(f.calls[3][0], 'create');
});

test('every configured Redis source is pinned to the same digest with no tag fallback', () => {
  assert.ok(Object.isFrozen(REDIS_IMAGE_SOURCES));
  assert.deepEqual(REDIS_IMAGE_SOURCES, [
    `docker.io/library/redis@${REDIS_DIGEST}`,
    `mirror.gcr.io/library/redis@${REDIS_DIGEST}`,
    `public.ecr.aws/docker/library/redis@${REDIS_DIGEST}`,
  ]);
  const parsed = assertPinnedRedisSources(REDIS_IMAGE_SOURCES, REDIS_DIGEST);
  assert.deepEqual(
    parsed.map((entry) => entry.registry),
    ['docker.io', 'mirror.gcr.io', 'public.ecr.aws']
  );
  for (const source of REDIS_IMAGE_SOURCES) {
    const parts = source.split('@');
    assert.equal(parts.length, 2, source);
    assert.equal(parts[1], REDIS_DIGEST, source);
    assert.equal(parts[0].split(':').length, 1, `unexpected tag in ${source}`);
  }
});

test('image policy rejects unqualified, tagged, unpinned, unknown-registry, or mirrorless sources', () => {
  const wrongDigest = `sha256:${'0'.repeat(64)}`;
  for (const badRef of [
    '',
    'redis',
    'redis:7.4-alpine',
    `redis@${REDIS_DIGEST}`,
    `library/redis@${REDIS_DIGEST}`,
    `docker.io/redis@${REDIS_DIGEST}`,
    'docker.io/library/redis',
    'docker.io/library/redis:7.4-alpine',
    `docker.io/library/redis:7.4-alpine@${REDIS_DIGEST}`,
    `mirror.gcr.io/library/redis:7.4-alpine@${REDIS_DIGEST}`,
    `public.ecr.aws/docker/library/redis:7.4-alpine`,
    `evil.example/library/redis@${REDIS_DIGEST}`,
    `docker.io/library/redis@${wrongDigest}`,
  ]) {
    assert.throws(
      () => assertPinnedImageRef(badRef, REDIS_DIGEST),
      /Refusing|mismatched digest/
    );
  }
  assert.throws(() => assertPinnedRedisSources([]), /non-empty/);
  assert.throws(
    () => assertPinnedRedisSources([REDIS_IMAGE]),
    /non-Docker-Hub mirror/
  );
  assert.throws(
    () =>
      assertPinnedRedisSources([
        REDIS_IMAGE,
        REDIS_IMAGE,
        `mirror.gcr.io/library/redis@${REDIS_DIGEST}`,
      ]),
    /Duplicate/
  );
});

test('Docker Hub 429 and 401 immediately fall back to mirror.gcr.io by exact digest', async () => {
  for (const stderr of [
    'toomanyrequests: You have reached your unauthenticated pull rate limit. 429 Too Many Requests',
    'unexpected HTTP status: 401 Unauthorized',
  ]) {
    const pauses = [];
    const f = fixture({ sleep: async (ms) => pauses.push(ms) });
    const docker = f.options.docker;
    f.options.docker = async (args) => {
      if (args[0] === 'pull' && args[1] === REDIS_IMAGE_SOURCES[0]) {
        f.calls.push(args);
        throw Object.assign(new Error('docker pull failed'), { stderr });
      }
      return docker(args);
    };

    assert.equal(await withDisposableRedis(f.options), 0);
    assert.deepEqual(f.calls.slice(0, 2), [
      ['pull', REDIS_IMAGE_SOURCES[0]],
      ['pull', REDIS_IMAGE_SOURCES[1]],
    ]);
    assert.deepEqual(pauses, []);
    const create = f.calls.find((args) => args[0] === 'create');
    assert.ok(create.includes(REDIS_IMAGE_SOURCES[1]));
    assert.equal(create.includes(REDIS_IMAGE_SOURCES[0]), false);
    assert.deepEqual(f.logs, [
      'disposable-redis: pull from docker.io failed; trying next exact-digest mirror',
      `disposable-redis: pulled pinned image from mirror.gcr.io (${REDIS_IMAGE_SOURCES[1]})`,
    ]);
  }
});

test('falls back to public.ecr.aws when Docker Hub rate-limits and mirror.gcr.io exhausts 5xx retries', async () => {
  const pauses = [];
  const f = fixture({ sleep: async (ms) => pauses.push(ms) });
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    if (args[0] === 'pull' && args[1] === REDIS_IMAGE_SOURCES[0]) {
      f.calls.push(args);
      throw Object.assign(new Error('docker pull failed'), {
        stderr: 'toomanyrequests: 429 Too Many Requests',
      });
    }
    if (args[0] === 'pull' && args[1] === REDIS_IMAGE_SOURCES[1]) {
      f.calls.push(args);
      throw Object.assign(new Error('docker pull failed'), {
        stderr: '503 Service Unavailable',
      });
    }
    return docker(args);
  };

  assert.equal(await withDisposableRedis(f.options), 0);
  assert.deepEqual(f.calls.slice(0, 4), [
    ['pull', REDIS_IMAGE_SOURCES[0]],
    ['pull', REDIS_IMAGE_SOURCES[1]],
    ['pull', REDIS_IMAGE_SOURCES[1]],
    ['pull', REDIS_IMAGE_SOURCES[2]],
  ]);
  assert.deepEqual(pauses, [1_000]);
  const create = f.calls.find((args) => args[0] === 'create');
  assert.ok(create.includes(REDIS_IMAGE_SOURCES[2]));
  assert.deepEqual(f.logs, [
    'disposable-redis: pull from docker.io failed; trying next exact-digest mirror',
    'disposable-redis: pull from mirror.gcr.io failed; trying next exact-digest mirror',
    `disposable-redis: pulled pinned image from public.ecr.aws (${REDIS_IMAGE_SOURCES[2]})`,
  ]);
});

test('pullPinnedRedis rejects unpinned custom sources before invoking docker', async () => {
  let called = false;
  const controller = new AbortController();
  await assert.rejects(
    pullPinnedRedis(
      async () => {
        called = true;
      },
      async () => {},
      controller.signal,
      {
        sources: ['redis:7.4-alpine', REDIS_IMAGE_SOURCES[1]],
        log: () => {},
      }
    ),
    /Refusing/
  );
  assert.equal(called, false);
});

test('fleet-ci with-redis.sh pins the exact same Redis digest across all three registries', () => {
  const script = fs.readFileSync(
    path.join(root, 'scripts/fleet-ci/with-redis.sh'),
    'utf8'
  );
  const lines = new Set(script.split(/\r?\n/).map((line) => line.trim()));
  assert.ok(lines.has(`digest='${REDIS_DIGEST}'`));
  assert.ok(lines.has('"docker.io/library/redis@${digest}"'));
  assert.ok(lines.has('"mirror.gcr.io/library/redis@${digest}"'));
  assert.ok(lines.has('"public.ecr.aws/docker/library/redis@${digest}"'));
  assert.equal(/redis:[0-9a-z.-]+/i.test(script), false);
});

test('registry retry exhaustion and permanent pull errors exhaust all mirrors before failing', async () => {
  for (const [stderr, expectedCalls, expectedPauses] of [
    [
      'unexpected HTTP status: 503 Service Unavailable',
      [
        ['pull', REDIS_IMAGE_SOURCES[0]],
        ['pull', REDIS_IMAGE_SOURCES[0]],
        ['pull', REDIS_IMAGE_SOURCES[0]],
        ['pull', REDIS_IMAGE_SOURCES[1]],
        ['pull', REDIS_IMAGE_SOURCES[1]],
        ['pull', REDIS_IMAGE_SOURCES[2]],
        ['pull', REDIS_IMAGE_SOURCES[2]],
      ],
      [1_000, 3_000, 1_000, 1_000],
    ],
    [
      'unexpected HTTP status: 401 Unauthorized',
      REDIS_IMAGE_SOURCES.map((source) => ['pull', source]),
      [],
    ],
    [
      'manifest unknown',
      REDIS_IMAGE_SOURCES.map((source) => ['pull', source]),
      [],
    ],
  ]) {
    const pauses = [];
    const f = fixture({ sleep: async (ms) => pauses.push(ms) });
    const failure = Object.assign(new Error('docker pull failed'), { stderr });
    f.options.docker = async (args) => {
      f.calls.push(args);
      throw failure;
    };

    await assert.rejects(withDisposableRedis(f.options), (error) => {
      return error === failure;
    });
    assert.deepEqual(f.calls, expectedCalls);
    assert.deepEqual(pauses, expectedPauses);
  }
});

test('a signal during registry backoff stops before the next pull', async () => {
  const f = fixture();
  f.options.docker = async (args) => {
    f.calls.push(args);
    throw Object.assign(new Error('docker pull failed'), {
      stderr: '502 Bad Gateway',
    });
  };
  f.options.sleep = async () => f.signals.emit('SIGTERM');

  await assert.rejects(withDisposableRedis(f.options), /aborted/);
  assert.deepEqual(f.calls, [['pull', REDIS_IMAGE]]);
  assert.equal(f.signals.listenerCount('SIGTERM'), 0);
});

test('non-web and paused-runtime-only shards never provision Redis', async () => {
  for (const packages of [
    ['@tuturuuu/meet'],
    ['@tuturuuu/tanstack-web'],
    ['@tuturuuu/backend'],
  ]) {
    const f = fixture({ packages });
    assert.equal(await withDisposableRedis(f.options), 0);
    assert.deepEqual(f.calls, []);
  }
});

test('local reuse requires explicit fixture opt-in and exactly one local endpoint', async () => {
  for (const env of [
    {},
    { REDIS_URL: 'redis://production.invalid' },
    { LIVE_MINT_TEST_REDIS_DISPOSABLE: '1' },
    {
      LIVE_MINT_TEST_REDIS_DISPOSABLE: '1',
      LIVE_MINT_TEST_REDIS_PORT: '65536',
    },
    {
      LIVE_MINT_TEST_REDIS_DISPOSABLE: '1',
      LIVE_MINT_TEST_REDIS_SOCKET: 'relative.sock',
    },
  ]) {
    const f = fixture({ env, platform: 'darwin' });
    await assert.rejects(
      withDisposableRedis(f.options),
      /disposable Redis|Disposable Redis/
    );
    assert.deepEqual(f.calls, []);
  }
  for (const endpoint of [
    { LIVE_MINT_TEST_REDIS_PORT: '16310' },
    { LIVE_MINT_TEST_REDIS_SOCKET: '/tmp/owned.sock' },
  ]) {
    let received;
    const env = { LIVE_MINT_TEST_REDIS_DISPOSABLE: '1', ...endpoint };
    const f = fixture({
      env,
      platform: 'darwin',
      run: async (value) => {
        received = value;
      },
    });
    await withDisposableRedis(f.options);
    assert.deepEqual(received, env);
    assert.deepEqual(f.calls, []);
  }
});

test('automatic provisioning refuses Studio and self-hosted CI', async () => {
  for (const [platform, env] of [
    ['darwin', ci],
    ['linux', { ...ci, RUNNER_ENVIRONMENT: 'self-hosted' }],
    // A self-hosted main push that opts in to an operator-owned Redis is
    // refused too: CI never reuses a runner's local service.
    [
      'linux',
      {
        ...ci,
        RUNNER_ENVIRONMENT: 'self-hosted',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: 'refs/heads/main',
        LIVE_MINT_TEST_REDIS_DISPOSABLE: '1',
        LIVE_MINT_TEST_REDIS_PORT: '16310',
      },
    ],
  ]) {
    const f = fixture({ platform, env });
    await assert.rejects(withDisposableRedis(f.options), /ephemeral/);
    assert.deepEqual(f.calls, []);
  }
});

test('cleanup runs after test errors and nonzero exits', async () => {
  const f = fixture({
    run: async () => {
      throw new Error('test failed');
    },
  });
  await assert.rejects(withDisposableRedis(f.options), /test failed/);
  assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
});

test('readiness is bounded and failed startup cleans only the owned container', async () => {
  const f = fixture();
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    if (args[0] === 'exec') throw new Error('not ready');
    return result;
  };
  await assert.rejects(withDisposableRedis(f.options), /readiness deadline/);
  assert.equal(f.calls.filter((args) => args[0] === 'exec').length, 30);
  assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
});

test('a create command with unknown outcome reconciles ownership before cleanup', async () => {
  const f = fixture();
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    if (args[0] === 'create') throw new Error('create timed out');
    return result;
  };
  await assert.rejects(withDisposableRedis(f.options), /create timed out/);
  assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
});

test('cleanup failure is a failed run, never a clean receipt', async () => {
  const f = fixture();
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    if (args[0] === 'rm') throw new Error('cleanup failed');
    return result;
  };
  await assert.rejects(withDisposableRedis(f.options), /cleanup failed/);
});

test('SIGINT and SIGTERM abort the owned test and clean its fixture', async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const f = fixture();
    f.options.run = async (_env, abort) => {
      f.signals.emit(signal);
      abort.throwIfAborted();
    };
    await assert.rejects(withDisposableRedis(f.options), /aborted/);
    assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
    assert.equal(f.signals.listenerCount(signal), 0);
  }
});

test('Turbo admits fixture identity and endpoint without relying on production Redis', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'turbo.json')));
  const web = JSON.parse(
    fs.readFileSync(path.join(root, 'apps/web/turbo.json'))
  ).tasks.test;
  assert.deepEqual(web.env, [
    '$TURBO_EXTENDS$',
    'LIVE_MINT_TEST_REDIS_DISPOSABLE',
  ]);
  assert.deepEqual(web.passThroughEnv, [
    '$TURBO_EXTENDS$',
    'LIVE_MINT_TEST_REDIS_PORT',
    'LIVE_MINT_TEST_REDIS_SOCKET',
  ]);
  for (const key of [
    ...config.tasks.test.env,
    ...(config.tasks.test.passThroughEnv ?? []),
  ]) {
    assert.ok(!key.startsWith('LIVE_MINT_TEST_REDIS_'), key);
  }
  const runner = fs.readFileSync(
    path.join(root, 'scripts/ci/run-test-shard.js'),
    'utf8'
  );
  assert.match(runner, /withDisposableRedis\(/);
  const publicRunner = fs.readFileSync(
    path.join(root, 'scripts/ci/public-test-shard.js'),
    'utf8'
  );
  assert.match(publicRunner, /scripts\/ci\/run-test-shard\.js/);
  const workflow = fs.readFileSync(
    path.join(root, '.github/workflows/turbo-unit-tests.yaml'),
    'utf8'
  );
  assert.match(workflow, /node scripts\/ci\/run-test-shard\.js/);
});

test('the actual web shard runner selects all shard workspaces and passes the opted-in fixture to its test child', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-shard-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const output = path.join(directory, 'child.jsonl');
  const binary = path.join(directory, 'bun');
  fs.writeFileSync(
    binary,
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(process.env.FIXTURE_RESULT, JSON.stringify({args:process.argv.slice(2), opt:process.env.LIVE_MINT_TEST_REDIS_DISPOSABLE, port:process.env.LIVE_MINT_TEST_REDIS_PORT, socket:process.env.LIVE_MINT_TEST_REDIS_SOCKET ?? null}) + '\\n');\n`,
    { mode: 0o700 }
  );
  const scripts = path.join(directory, 'scripts/ci');
  fs.mkdirSync(scripts, { recursive: true });
  for (const name of [
    'run-test-shard.js',
    'test-shards.js',
    'disposable-redis.js',
    'refuse-outside-connections.cjs',
    'unit-test-outside.js',
  ]) {
    fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
  }
  const webDirectory = path.join(directory, 'apps/web');
  const tinyDirectory = path.join(directory, 'packages/tiny');
  fs.mkdirSync(webDirectory, { recursive: true });
  fs.mkdirSync(tinyDirectory, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'apps/web/package.json'),
    path.join(webDirectory, 'package.json')
  );
  // Two test files give the companion workspace weight 2 so it sorts ahead of web (weight 1).
  fs.writeFileSync(
    path.join(tinyDirectory, 'package.json'),
    JSON.stringify({
      name: '@tuturuuu/z-tiny',
      scripts: { test: 'vitest run' },
    })
  );
  fs.writeFileSync(path.join(tinyDirectory, 'a.test.js'), '');
  fs.writeFileSync(path.join(tinyDirectory, 'b.test.js'), '');
  const stdout = execFileSync(
    process.execPath,
    ['scripts/ci/run-test-shard.js', '0', '1'],
    {
      cwd: directory,
      encoding: 'utf8',
      timeout: testProcessBudget(15_000),
      env: {
        PATH: directory + path.delimiter + process.env.PATH,
        HOME: directory,
        FIXTURE_RESULT: output,
        LIVE_MINT_TEST_REDIS_DISPOSABLE: '1',
        LIVE_MINT_TEST_REDIS_PORT: '16310',
      },
    }
  );
  assert.deepEqual(JSON.parse(stdout.trim()), {
    shard: 0,
    total: 1,
    packages: ['@tuturuuu/z-tiny', '@tuturuuu/web'],
    weight: 3,
  });
  const invocations = fs
    .readFileSync(output, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(invocations.length, 1);
  const [child] = invocations;
  assert.equal(child.opt, '1');
  assert.equal(child.port, '16310');
  assert.equal(child.socket, null);
  assert.deepEqual(child.args, [
    'turbo:local',
    'run',
    'test',
    '--concurrency=2',
    '--filter=@tuturuuu/z-tiny',
    '--filter=@tuturuuu/web',
    '--filter=!@tuturuuu/tanstack-web',
    '--',
    '--maxWorkers=2',
  ]);
});

test('pull failure does not create or remove any container', async () => {
  const f = fixture({
    docker: async (args) => {
      assert.equal(args[0], 'pull');
      throw new Error('pull failed');
    },
  });
  await assert.rejects(withDisposableRedis(f.options), /pull failed/);
  assert.equal(f.signals.listenerCount('SIGTERM'), 0);
});

test('non-loopback publication is rejected and the owned fixture is removed', async () => {
  const f = fixture();
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    return args[0] === 'port' ? { stdout: '0.0.0.0:32123' } : result;
  };
  await assert.rejects(withDisposableRedis(f.options), /not loopback/);
  assert.deepEqual(f.calls.at(-1), ['rm', '--force', '--volumes', id]);
});

test('ambiguous cleanup refuses to remove foreign container identifiers', async () => {
  const f = fixture();
  const docker = f.options.docker;
  f.options.docker = async (args) => {
    const result = await docker(args);
    return args[0] === 'container'
      ? { stdout: id + '\n' + 'b'.repeat(64) }
      : result;
  };
  await assert.rejects(
    withDisposableRedis(f.options),
    /ownership is ambiguous/
  );
  assert.equal(f.calls.filter((args) => args[0] === 'rm').length, 0);
});
