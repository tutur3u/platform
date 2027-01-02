import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  assertTasksNotStopped,
  requireTasksForward,
  tasksGuardedUpload,
  tasksReleaseFence,
} from './tasks-release-fence.mjs';

const source = 'a'.repeat(40);
const worker = 'tuturuuu-tasks';
const dispatch = {
  TASKS_INDEPENDENT_RELEASE: 'true',
  GITHUB_ACTIONS: 'true',
  DC_PROJECT: 'tasks',
  DC_ENVIRONMENT: 'production',
  TASKS_REQUESTED_SHA: source,
  TASKS_PUBLICATION_ENVIRONMENT: 'tasks-production',
  GITHUB_SHA: source,
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@refs/heads/main',
  DEPLOY_COORDINATOR_MODE: 'enforce',
};

test('the Tasks writer admits only its protected exact main dispatch', () => {
  assert.ok(tasksReleaseFence(dispatch, source));
  for (const override of [
    { GITHUB_REF: 'refs/heads/production' },
    { DC_PROJECT: 'calendar' },
    { GITHUB_ACTIONS: 'false' },
    { GITHUB_EVENT_NAME: 'push' },
    { TASKS_PUBLICATION_ENVIRONMENT: 'other-production' },
    { DEPLOY_COORDINATOR_MODE: 'observe' },
    { TASKS_REQUESTED_SHA: 'b'.repeat(40) },
  ]) {
    assert.throws(() =>
      tasksReleaseFence({ ...dispatch, ...override }, source)
    );
  }
});

test('Tasks preview leaves time in the same coordinator grant for activation', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tasks-preview-grant-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const stateFile = join(directory, 'lease.json');
  const fence = tasksReleaseFence(
    { ...dispatch, DC_STATE_FILE: stateFile },
    source
  );
  const grant = {
    jobId: 'deployment',
    attemptId: 'attempt',
    epoch: 1,
    workerId: 'tuturuuu-tasks',
    targetLockId: 'tasks:production:default',
    leaseDeadline: new Date(180_000).toISOString(),
  };
  writeFileSync(
    stateFile,
    JSON.stringify({ deploymentId: grant.jobId, grant })
  );
  assert.equal(fence.previewTimeRemaining(60_000), 30_000);
  assert.equal(fence.previewTimeRemaining(100_000), 0);

  const renewed = { ...grant, leaseDeadline: new Date(360_000).toISOString() };
  writeFileSync(`${stateFile}.renewal`, JSON.stringify(renewed));
  assert.equal(fence.previewTimeRemaining(60_000), 210_000);
  writeFileSync(
    `${stateFile}.renewal`,
    JSON.stringify({ ...renewed, epoch: 2 })
  );
  assert.equal(fence.previewTimeRemaining(60_000), 30_000);
});

test('Tasks admission rejects a downgrade before capturing a release receipt', async () => {
  const previousSha = 'b'.repeat(40);
  const check = (status) =>
    requireTasksForward({
      previousSha,
      sourceSha: source,
      token: 'fixture-token',
      fetcher: (endpoint) => {
        assert.equal(
          endpoint,
          `https://api.github.com/repos/tutur3u/platform/compare/${source}...${previousSha}?per_page=1&page=2`
        );
        return Response.json(comparisonFor(endpoint, status));
      },
    });
  await assert.rejects(() => check('ahead'), /downgrade/u);
  await assert.rejects(() => check('diverged'), /downgrade/u);
  await assert.doesNotReject(() => check('behind'));
  const publication = readFileSync(
    new URL('./tasks-native-publish.mjs', import.meta.url),
    'utf8'
  );
  assert.match(
    publication,
    /await buildSha\(previousVersion\);\s+await requireTasksForward\(\{ previousSha, sourceSha \}\);\s+const receipt =/u
  );
});

test('Tasks refuses a production commit behind the serving standalone source in Git', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tasks-release-ancestry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = (message) => {
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-qm',
      message
    );
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  const production = commit('source before standalone publication');
  const serving = commit('standalone release already serving');
  const successor = commit('new production source');
  git('checkout', '--detach', production);
  const diverged = commit('unrelated production source');

  const check = (sourceSha) =>
    requireTasksForward({
      previousSha: serving,
      sourceSha,
      token: 'fixture-token',
      fetcher: (endpoint) => {
        const comparison =
          /^https:\/\/api\.github\.com\/repos\/tutur3u\/platform\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40})\?per_page=1&page=2$/u.exec(
            endpoint
          );
        assert.ok(comparison);
        const [, candidate, active] = comparison;
        assert.equal(active, serving);
        assert.equal(candidate, sourceSha);
        if (active === candidate)
          return Response.json(comparisonFor(endpoint, 'identical'));
        const common = git('merge-base', active, candidate);
        if (common === active)
          return Response.json(comparisonFor(endpoint, 'behind'));
        if (common === candidate)
          return Response.json(comparisonFor(endpoint, 'ahead'));
        return Response.json(comparisonFor(endpoint, 'diverged'));
      },
    });
  await assert.rejects(() => check(production), /downgrade/u);
  await assert.rejects(() => check(diverged), /downgrade/u);
  await assert.doesNotReject(() => check(serving));
  await assert.doesNotReject(() => check(successor));
});

for (const advanced of [false, true]) {
  test(`Tasks pinned CLI ${advanced ? 'refuses after main advances' : 'creates and records the version'}`, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'tasks-upload-pin-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const build = join(directory, 'cf-output');
    const output = join(build, '.cloudflare/output/v1');
    const dir = join(output, 'workers/default');
    mkdirSync(join(dir, 'bundle'), { recursive: true });
    writeFileSync(join(dir, 'bundle/index.js'), 'export default {};');
    writeFileSync(
      join(output, 'config.json'),
      JSON.stringify({
        buildContext: { mode: 'production', isPreview: false },
      })
    );
    writeFileSync(
      join(dir, 'worker.config.json'),
      JSON.stringify({
        name: worker,
        compatibilityDate: '2026-01-01',
        env: {},
        manifest: {
          type: 'complete',
          mainModule: 'index.js',
          modules: { 'index.js': { type: 'esm' } },
        },
      })
    );
    writeFileSync(
      join(build, 'void-cf-receipt.json'),
      JSON.stringify({ worker, treeSha256: buildOutputTreeDigest(build) })
    );
    const baseline = '10000000-0000-4000-8000-000000000000';
    const candidate = '20000000-0000-4000-8000-000000000000';
    let serviceReads = 0;
    let writes = 0;
    let checkedVersion = false;
    const upload = tasksGuardedUpload({
      directory,
      env: process.env,
      gate: {
        account: 'a'.repeat(32),
        token: 'fixture',
        reserve: async (phase) => assert.equal(phase, 'upload'),
        verifyDeployment: async () => {},
        revalidate: async () => {
          checkedVersion = true;
          if (advanced) assert.equal(serviceReads, 0, 'Main advanced');
        },
        cloudflare: async (url, { method }) => {
          let result;
          if (method === 'POST') {
            assert.ok(url.pathname.endsWith('/versions'));
            writes += 1;
            result = { id: candidate, metadata: { has_preview: false } };
          } else if (url.pathname.endsWith('/deployments')) {
            result = {
              deployments: [
                { versions: [{ version_id: baseline, percentage: 100 }] },
              ],
            };
          } else if (url.pathname.endsWith(`/services/${worker}`)) {
            serviceReads += 1;
            result = {
              id: worker,
              default_environment: {
                environment: 'production',
                script: { id: worker },
              },
            };
          } else if (url.pathname.endsWith('/versions')) {
            result = [{ id: candidate }];
          } else {
            result = {
              id: url.pathname.split('/').at(-1),
              bindings: [],
              compatibility_date: '2026-01-01',
              main_module: 'index.js',
            };
          }
          return Response.json({ success: true, result });
        },
      },
    });
    const receipts = [];
    const run = () =>
      upload(
        { build, message: source },
        {
          inheritedSecrets: [],
          onUploaded: (version) => receipts.push(version),
        }
      );
    if (advanced) {
      await assert.rejects(run, /refused the request/u);
      assert.deepEqual(receipts, []);
    } else {
      assert.equal((await run()).versionId, candidate);
      assert.deepEqual(receipts, [candidate]);
    }
    assert.equal(serviceReads, 1);
    assert.equal(checkedVersion, true);
    assert.equal(writes, advanced ? 0 : 1);
  });
}

test('Tasks forward effects require a clean lease child and the exact main ref', (t) => {
  const pinEnvKeys = [
    'GITHUB_ACTIONS',
    'RUNNER_TEMP',
    'GITHUB_RUN_ID',
    'GITHUB_RUN_ATTEMPT',
  ];
  const savedPinEnv = Object.fromEntries(
    pinEnvKeys.map((key) => [key, process.env[key]])
  );
  t.after(() => {
    for (const key of pinEnvKeys) {
      if (savedPinEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedPinEnv[key];
    }
  });
  for (const key of pinEnvKeys) delete process.env[key];

  const calls = [];
  let current = source;
  let denied = false;
  const fence = tasksReleaseFence(
    {
      ...dispatch,
      GH_TOKEN: 'fixture-gh',
      CLOUDFLARE_API_TOKEN: 'fixture-cf',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-oidc',
    },
    source,
    {
      exec(command, args, { env }) {
        if (command === 'git') {
          calls.push('pin');
          return `${current}\trefs/heads/main\n`;
        }
        assert.deepEqual(args, [
          'scripts/ci/deploy-coordinator-client.mjs',
          'check',
        ]);
        assert.equal(env.GH_TOKEN, undefined);
        assert.equal(env.CLOUDFLARE_API_TOKEN, undefined);
        assert.equal(env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, 'fixture-oidc');
        calls.push('lease');
        if (denied) throw new Error('Lease denied');
      },
    }
  );
  fence.forward();
  assert.deepEqual(calls.splice(0), ['lease', 'pin']);
  current = 'b'.repeat(40);
  assert.throws(
    () => fence.forward(),
    /Cannot verify fetched|not reachable|ref changed/u
  );
  assert.equal(calls[0], 'lease');
  assert.equal(calls[1], 'pin');
  calls.splice(0);
  denied = true;
  assert.throws(() => fence.forward(), /Lease denied/u);
  assert.deepEqual(calls, ['lease']);
});

test('only an opted-in release-tag forward check gets the job read token', () => {
  const tag = `refs/tags/release/tasks/${source.slice(0, 12)}`;
  const tagged = {
    ...dispatch,
    GITHUB_REF: tag,
    GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${tag}`,
    GH_TOKEN: 'fixture-gh',
    DC_RELEASE_READ_TOKEN: 'true',
    CLOUDFLARE_API_TOKEN: 'fixture-cf',
  };
  const seen = (env) => {
    const calls = [];
    const fence = tasksReleaseFence(env, source, {
      exec: (_command, [, phase], options) => {
        assert.equal(options.env.CLOUDFLARE_API_TOKEN, undefined);
        calls.push([phase, options.env.GH_TOKEN]);
      },
    });
    fence.lease();
    fence.recovery();
    return calls;
  };
  const without = [
    ['check', undefined],
    ['check-tasks-recovery', undefined],
  ];
  assert.deepEqual(seen(tagged), [['check', 'fixture-gh'], without[1]]);
  assert.deepEqual(
    seen({ ...tagged, DC_RELEASE_READ_TOKEN: undefined }),
    without
  );
  assert.deepEqual(
    seen({ ...dispatch, GH_TOKEN: 'x', DC_RELEASE_READ_TOKEN: 'true' }),
    without
  );
});

test('the Tasks publisher wires the guarded upload and keeps recovery off the main pin', () => {
  const publication = readFileSync(
    new URL('./tasks-native-publish.mjs', import.meta.url),
    'utf8'
  );
  assert.match(
    publication,
    /const publishOutput\s*=\s*fence\s*&&\s*tasksGuardedUpload\(/u
  );
  assert.match(
    publication,
    /reserve: fence\.lease,\s+revalidate: fence\.forward/u
  );
  assert.match(
    publication,
    /await uploadTasksVersion\([\s\S]*?\{\s*publishOutput,\s*beforeWrite: assertTasksNotStopped,\s*onUploaded/u
  );
  assert.match(
    publication,
    /assertRequiredBindings\(version\);\s+const preview = await setTraffic\(/u
  );
  assert.match(
    publication,
    /if \(phase === 'rollback'\) fence\?\.recovery\(\);\s+const active = await activeDeployment\(\);/u
  );
  assert.match(
    publication,
    /if \(phase !== 'rollback'\) fence\?\.forward\(\);/u
  );
  assert.match(
    publication,
    /function discardCandidate\([^)]*\)\s*\{\s*try\s*\{\s*assertTasksNotStopped\(\);\s*const result = deleteTasksVersion/u
  );
});

test('Tasks ancestry uses the default GitHub API and workflow token', () => {
  const previousSha = 'b'.repeat(40);
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import { requireTasksForward } from './scripts/ci/tasks-release-fence.mjs';
    import { comparisonFor } from './scripts/ci/github-compare-test-fixtures.mjs';
    globalThis.fetch = (url, init) => {
      assert.equal(url, 'https://api.github.com/repos/tutur3u/platform/compare/${source}...${previousSha}?per_page=1&page=2');
      assert.equal(init.headers.Authorization, 'Bearer fixture-token');
      assert.equal(init.redirect, 'error');
      return Response.json(comparisonFor(url, 'ahead'));
    };
    await assert.rejects(requireTasksForward({ previousSha: '${previousSha}', sourceSha: '${source}' }), /downgrade/u);
  `,
    ],
    {
      env: { PATH: process.env.PATH, GH_TOKEN: 'fixture-token' },
      stdio: 'pipe',
    }
  );
});

function coordinatorFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tasks-coordinator-recovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const state = join(directory, 'state.json');
  writeFileSync(
    state,
    JSON.stringify({
      deploymentId: 'fixture-deployment',
      grant: {
        attemptId: 'fixture-attempt',
        epoch: 1,
        leaseDeadline: new Date(Date.now() + 60_000).toISOString(),
      },
    })
  );
  const env = {
    ...dispatch,
    DC_STATE_FILE: state,
    DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.invalid',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.invalid/token',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-bearer',
  };
  const run = (reply, phase = 'check-tasks-recovery') => {
    const fixture = `data:text/javascript,${encodeURIComponent(`
      globalThis.fetch = async (url) => {
        if (url.startsWith('https://oidc.invalid/'))
          return Response.json({ value: 'fixture-oidc' });
        ${reply}
      };
    `)}`;
    return spawnSync(
      process.execPath,
      ['--import', fixture, 'scripts/ci/deploy-coordinator-client.mjs', phase],
      { encoding: 'utf8', timeout: 10_000, env }
    );
  };
  return { run, state, env };
}

const refusedConnection =
  "throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });";
const stoppedReply =
  "return Response.json({ error: 'STOPPED' }, { status: 503 });";

test('Tasks recovery warns only for an established pre-response transport failure', (t) => {
  const { run } = coordinatorFixture(t);
  const outage = run(refusedConnection);
  assert.equal(outage.status, 0, outage.stderr);
  assert.match(outage.stderr, /proceeding without a lease/u);
  const unknown = run("throw new TypeError('fetch failed');");
  assert.equal(unknown.status, 1, unknown.stderr);
  assert.doesNotMatch(unknown.stderr, /proceeding without a lease/u);
});

for (const [name, reply] of [
  [
    'interrupted 503 body',
    `return new Response(new ReadableStream({
    start(controller) { controller.error(new Error('connection reset')); }
  }), { status: 503 });`,
  ],
  ['malformed 503 JSON', "return new Response('{malformed', { status: 503 });"],
  ['403 denial', "return Response.json({ error: 'DENIED' }, { status: 403 });"],
  [
    '409 denial',
    "return Response.json({ error: 'LEASE_EXPIRED' }, { status: 409 });",
  ],
]) {
  test(`Tasks recovery refuses ${name}`, (t) => {
    const result = coordinatorFixture(t).run(reply);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /refused the lease/u);
    assert.doesNotMatch(result.stderr, /proceeding without a lease/u);
  });
}

test('STOP at activation prevents traffic writes during rollback outages', (t) => {
  const { run, env } = coordinatorFixture(t);
  let writes = 0;
  const activate = run(stoppedReply, 'check');
  assert.equal(activate.status, 1, activate.stderr);
  assert.match(activate.stderr, /refused the lease \(STOPPED\)/u);
  const fence = tasksReleaseFence(env, source, {
    exec(_command, [, phase]) {
      const result = run(refusedConnection, phase);
      if (result.status !== 0) throw new Error(result.stderr);
    },
  });
  const restore = () => {
    fence.recovery();
    writes += 1;
  };
  assert.throws(restore, /STOPPED/u);
  // The same persisted attempt state is used by the separate reconciliation step.
  assert.throws(restore, /STOPPED/u);
  assert.throws(() => assertTasksNotStopped(env), /release was stopped/u);
  assert.equal(writes, 0);
});

test('an interrupted response preserves an already received STOP denial', (t) => {
  const { run, state } = coordinatorFixture(t);
  const result = run(`return new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"error":"STOPPED",')); },
    pull(controller) { controller.error(new Error('interrupted')); }
  }), { status: 503 });`);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(readFileSync(`${state}.stopped`, 'utf8'), 'STOPPED');
});

async function runPublisherRollback(t, extraEnv, loopback) {
  const { env, state } = coordinatorFixture(t);
  const directory = dirname(state);
  const writes = join(directory, 'traffic-writes');
  const candidate = '22222222-2222-4222-8222-222222222222';
  const deploymentId = '11111111-1111-4111-8111-111111111111';
  const operation = 'tasks:33333333-3333-4333-8333-333333333333';
  writeFileSync(writes, '');
  writeFileSync(
    join(directory, 'receipt.json'),
    JSON.stringify({
      sourceSha: source,
      previousSha: 'b'.repeat(40),
      previousVersion: '44444444-4444-4444-8444-444444444444',
      candidateVersion: candidate,
      operation,
    })
  );
  if (extraEnv.TASKS_INDEPENDENT_RELEASE === 'false')
    writeFileSync(`${state}.stopped`, 'STOPPED');
  const compareFixture = new URL(
    './github-compare-test-fixtures.mjs',
    import.meta.url
  ).href;
  const fixture = `data:text/javascript,${encodeURIComponent(`
    import assert from 'node:assert/strict';
    import { appendFileSync } from 'node:fs';
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.origin === 'https://oidc.invalid') return Response.json({ value: 'fixture' });
      if (url.origin === 'https://coordinator.invalid') {
        assert.ok(${JSON.stringify(loopback ?? '')}, 'Unexpected coordinator request');
        return realFetch(new URL(url.pathname, ${JSON.stringify(loopback ?? '')}), init);
      }
      if (url.origin === 'https://tasks.tuturuuu.com') {
        return Response.json({ commitHash: '${'b'.repeat(40)}', appName: 'tasks' },
          { headers: { 'x-tuturuuu-runtime': 'native' } });
      }
      // The GH-446 rollback guard's reads: an allowed pre-image, so the
      // rollback reaches the lease and STOP fences these tests exercise.
      if (url.origin === 'https://api.github.com') {
        const { comparisonFor } = await import(${JSON.stringify(compareFixture)});
        return Response.json(comparisonFor(String(input), 'ahead'));
      }
      assert.equal(url.origin, 'https://api.cloudflare.com');
      if (/\\/workers\\/scripts\\/tuturuuu-tasks\\/versions\\//u.test(url.pathname))
        return Response.json({ success: true, result: { resources: { bindings: [
          { type: 'secret_text', name: 'APP_COORDINATION_TOKEN_SIGNER' },
        ] } } });
      assert.match(url.pathname, /\\/workers\\/scripts\\/tuturuuu-tasks\\/deployments$/u);
      if (init.method === 'POST') {
        appendFileSync(${JSON.stringify(writes)}, 'rollback\\n');
        return Response.json({ success: true, result: { id: '${deploymentId}' } });
      }
      assert.equal(init.method, 'GET');
      return Response.json({ success: true, result: { deployments: [{
        id: '${deploymentId}',
        versions: [{ version_id: '${candidate}', percentage: 100 }],
        annotations: { 'workers/message': '${operation}:preview' },
      }] } });
    };
  `)}`;
  const child = spawn(
    process.execPath,
    ['scripts/ci/tasks-native-publish.mjs', 'rollback'],
    {
      env: {
        ...env,
        ...extraEnv,
        TASKS_SOURCE_SHA: source,
        TASKS_PUBLICATION_DIR: directory,
        CLOUDFLARE_API_TOKEN: 'fixture',
        CLOUDFLARE_ACCOUNT_ID: 'c'.repeat(32),
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GH_TOKEN: 'fixture',
        NODE_OPTIONS: `--import=${fixture}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20_000,
    }
  );
  let output = '';
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
    });
  const [status] = await once(child, 'close');
  return { status, output, writes: readFileSync(writes, 'utf8') };
}

for (const interruption of ['reset', 'timeout']) {
  test(`real Tasks rollback refuses a ${interruption} after partial 503 headers`, async (t) => {
    const sockets = new Set();
    let prefixes = 0;
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => sockets.delete(socket));
      socket.once('data', () => {
        prefixes += 1;
        socket.write(
          'HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n'
        );
        if (interruption === 'reset') {
          const timer = setTimeout(() => socket.resetAndDestroy(), 100);
          socket.once('close', () => clearTimeout(timer));
        }
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    });
    const result = await runPublisherRollback(
      t,
      {},
      `http://127.0.0.1:${server.address().port}`
    );
    assert.ok(prefixes > 0, result.output);
    assert.equal(result.writes, '', result.output);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /LEASE_NOT_CONFIRMED/u);
  });
}

test('production-branch Tasks rollback honors a persisted coordinator STOP', async (t) => {
  const result = await runPublisherRollback(t, {
    TASKS_INDEPENDENT_RELEASE: 'false',
    GITHUB_REF: 'refs/heads/production',
  });
  assert.equal(result.writes, '', result.output);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /Tasks release was stopped/u);
});
