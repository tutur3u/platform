const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { isAbsolute } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

// Official library/redis 7.4-alpine manifest index, verified against Docker Hub,
// mirror.gcr.io, and public.ecr.aws.
const REDIS_DIGEST =
  'sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe';
const REDIS_IMAGE = `docker.io/library/redis@${REDIS_DIGEST}`;
const REDIS_IMAGE_SOURCES = Object.freeze([
  REDIS_IMAGE,
  `mirror.gcr.io/library/redis@${REDIS_DIGEST}`,
  `public.ecr.aws/docker/library/redis@${REDIS_DIGEST}`,
]);
const PINNED_REDIS_IMAGE_PATTERN =
  /^(docker\.io\/library\/redis|mirror\.gcr\.io\/library\/redis|public\.ecr\.aws\/docker\/library\/redis)@(sha256:[a-f0-9]{64})$/;
const LABEL = 'com.tuturuuu.ci.redis-owner';
const execute = promisify(execFile);

function assertPinnedImageRef(image, expectedDigest = REDIS_DIGEST) {
  if (typeof image !== 'string') {
    throw new Error('Pinned Redis image reference must be a string.');
  }
  const match = PINNED_REDIS_IMAGE_PATTERN.exec(image);
  if (!match) {
    throw new Error(
      `Refusing unpinned, tagged, or unqualified Redis image reference: ${image}`
    );
  }
  if (match[2] !== expectedDigest) {
    throw new Error(
      `Refusing Redis image with mismatched digest (${match[2]} !== ${expectedDigest}).`
    );
  }
  return {
    digest: match[2],
    image,
    registry: match[1].split('/')[0],
  };
}

function assertPinnedRedisSources(
  sources = REDIS_IMAGE_SOURCES,
  expectedDigest = REDIS_DIGEST
) {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new Error('Pinned Redis image sources must be a non-empty array.');
  }
  const seen = new Set();
  const parsed = sources.map((source) => {
    const info = assertPinnedImageRef(source, expectedDigest);
    if (seen.has(info.image)) {
      throw new Error(`Duplicate Redis image source: ${info.image}`);
    }
    seen.add(info.image);
    return info;
  });
  if (!parsed.some((entry) => entry.registry !== 'docker.io')) {
    throw new Error(
      'Pinned Redis image sources must include at least one non-Docker-Hub mirror.'
    );
  }
  return parsed;
}

function fixtureEnv(env, endpoint) {
  const result = { ...env, LIVE_MINT_TEST_REDIS_DISPOSABLE: '1' };
  delete result.LIVE_MINT_TEST_REDIS_PORT;
  delete result.LIVE_MINT_TEST_REDIS_SOCKET;
  return { ...result, ...endpoint };
}

function ownedLocalEndpoint(env) {
  if (env.LIVE_MINT_TEST_REDIS_DISPOSABLE !== '1') {
    throw new Error(
      'Web tests require explicit owned disposable Redis opt-in.'
    );
  }
  const port = env.LIVE_MINT_TEST_REDIS_PORT;
  const socket = env.LIVE_MINT_TEST_REDIS_SOCKET;
  if (socket && !port && isAbsolute(socket)) {
    return { LIVE_MINT_TEST_REDIS_SOCKET: socket };
  }
  if (!socket && /^[1-9]\d*$/.test(port ?? '') && Number(port) <= 65535) {
    return { LIVE_MINT_TEST_REDIS_PORT: port };
  }
  throw new Error(
    'Disposable Redis requires one local port or absolute socket.'
  );
}

async function cleanupOwnedRedis(docker, name, owner) {
  const result = await docker([
    'container',
    'ls',
    '-aq',
    '--filter',
    `name=^/${name}$`,
    '--filter',
    `label=${LABEL}=${owner}`,
  ]);
  const ids = result.stdout.trim().split(/\s+/).filter(Boolean);
  if (ids.length > 1 || ids.some((id) => !/^[a-f0-9]{12,64}$/.test(id))) {
    throw new Error('Disposable Redis cleanup ownership is ambiguous.');
  }
  if (ids.length) await docker(['rm', '--force', '--volumes', ids[0]]);
}

function isTransientRegistryFailure(error) {
  return /\b(?:500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout)\b/i.test(
    error?.stderr ?? ''
  );
}

async function pullPinnedRedis(
  docker,
  sleep,
  signal,
  { sources = REDIS_IMAGE_SOURCES, log = (line) => console.info(line) } = {}
) {
  const validated = assertPinnedRedisSources(sources, REDIS_DIGEST);
  let lastError;
  for (let index = 0; index < validated.length; index++) {
    const { image, registry } = validated[index];
    const backoffs = index === 0 ? [1_000, 3_000, null] : [1_000, null];
    for (const backoff of backoffs) {
      signal.throwIfAborted();
      try {
        await docker(['pull', image], 120_000);
        log(
          `disposable-redis: pulled pinned image from ${registry} (${image})`
        );
        return image;
      } catch (error) {
        signal.throwIfAborted();
        lastError = error;
        if (backoff === null || !isTransientRegistryFailure(error)) {
          if (index + 1 < validated.length) {
            log(
              `disposable-redis: pull from ${registry} failed; trying next exact-digest mirror`
            );
          }
          break;
        }
      }
      await sleep(backoff, undefined, { signal });
    }
  }
  throw lastError;
}

async function withDisposableRedis({
  packages,
  run,
  env = process.env,
  platform = process.platform,
  docker = (args, timeout = 10_000) =>
    execute('docker', args, {
      timeout,
      maxBuffer: 1024 * 1024,
      env: Object.fromEntries(
        ['PATH', 'HOME', 'TMPDIR'].flatMap((key) =>
          env[key] === undefined ? [] : [[key, env[key]]]
        )
      ),
    }),
  sleep = delay,
  signals = process,
  sources = REDIS_IMAGE_SOURCES,
  log = (line) => console.info(line),
}) {
  if (!packages.includes('@tuturuuu/web')) return run(env);
  if (env.GITHUB_ACTIONS !== 'true') {
    return run(fixtureEnv(env, ownedLocalEndpoint(env)));
  }
  if (platform !== 'linux' || env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    throw new Error(
      'Automatic Redis fixtures require an ephemeral GitHub-hosted Linux runner.'
    );
  }
  const owner = randomUUID();
  const name = `ttr-test-redis-${owner}`;
  const controller = new AbortController();
  const stop = () => controller.abort();
  let createAttempted = false;
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  try {
    // Pull by immutable sha256 digest across Docker Hub and exact-digest mirrors,
    // then pass the exact pulled digest ref to docker create (never a tag; docker
    // tag targets cannot carry @sha256: digests).
    const pulledImage = await pullPinnedRedis(
      docker,
      sleep,
      controller.signal,
      { sources, log }
    );
    controller.signal.throwIfAborted();
    createAttempted = true;
    await docker(
      [
        'create',
        '--name',
        name,
        '--label',
        `${LABEL}=${owner}`,
        '--memory',
        '64m',
        '--memory-swap',
        '64m',
        '--cpus',
        '0.5',
        '--pids-limit',
        '64',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--read-only',
        '--user',
        '999:999',
        '--publish',
        '127.0.0.1::6379',
        pulledImage,
        'redis-server',
        '--bind',
        '0.0.0.0',
        '--protected-mode',
        'no',
        '--save',
        '',
        '--appendonly',
        'no',
        '--maxmemory',
        '16mb',
        '--maxmemory-policy',
        'noeviction',
      ],
      30_000
    );
    controller.signal.throwIfAborted();
    await docker(['start', name]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      controller.signal.throwIfAborted();
      try {
        const result = await docker(['exec', name, 'redis-cli', 'PING'], 1000);
        if (result.stdout.trim() === 'PONG') {
          ready = true;
          break;
        }
      } catch {
        /* A bounded readiness attempt may precede server startup. */
      }
      await sleep(200);
    }
    if (!ready)
      throw new Error('Disposable Redis readiness deadline exceeded.');
    const { stdout } = await docker(['port', name, '6379/tcp']);
    const match = /^127\.0\.0\.1:([1-9]\d*)$/.exec(stdout.trim());
    if (!match || Number(match[1]) > 65535)
      throw new Error('Redis published endpoint is not loopback.');
    controller.signal.throwIfAborted();
    return await run(
      fixtureEnv(env, { LIVE_MINT_TEST_REDIS_PORT: match[1] }),
      controller.signal
    );
  } finally {
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    // Wait for create/start to settle before reconciling an unknown command exit.
    // The random name plus ownership label fences every cleanup operation.
    if (createAttempted) await cleanupOwnedRedis(docker, name, owner);
  }
}

module.exports = {
  REDIS_DIGEST,
  REDIS_IMAGE,
  REDIS_IMAGE_SOURCES,
  assertPinnedImageRef,
  assertPinnedRedisSources,
  pullPinnedRedis,
  withDisposableRedis,
};
