import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import {
  ancestryHeaders,
  ANCESTRY_LIMITS,
  ANCESTRY_TOKEN_HEADER,
  ANONYMOUS_ANCESTRY_PROJECTS,
} from './deploy-coordinator-ancestry.mjs';
import { ENV, run } from './deploy-coordinator-client-fixture.mjs';
import {
  begin,
  createClient,
  heartbeat,
} from './deploy-coordinator-client.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const LIVE = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const TOKEN = `ghs_${'x'.repeat(36)}`;
const PROD = '/v1/projects/calendar/environments/production';
const cas = {
  observedCurrentSha: LIVE,
  ancestryProof: { baseSha: LIVE, headSha: NEXT, status: 'ahead' },
};
const ENVIRONMENT = {
  DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.tuturuuu.com',
  DC_MAX_WAIT_MINUTES: '60',
  GITHUB_SHA: NEXT,
  GH_TOKEN: TOKEN,
};
const created = { body: { deployment: { id: ID, status: 'queued' } } };
const granted = {
  body: {
    decision: 'granted',
    grant: {
      jobId: ID,
      attemptId: 'attempt-1',
      workerId: '42:1:deploy',
      epoch: 3,
      targetLockId: 'calendar:production:default',
      leaseDeadline: '2026-11-20T12:05:00.000Z',
    },
  },
};
const REFUSED = /registration failed \(403|^Error: ANCESTRY_UNCONFIRMED$/u;
const unconfirmed = (retryAfterSeconds) => ({
  status: 403,
  body: {
    error: 'NOT_DESCENDANT',
    ancestry: 'unconfirmed',
    message: 'GITHUB_API_403',
    github: {
      status: 403,
      authenticated: true,
      limit: 1000,
      remaining: 0,
      resetAt: '2026-12-17T09:00:00.000Z',
      retryAfter: null,
    },
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
  },
});

function harness(routes, env = {}) {
  const h = run({ ...ENVIRONMENT, ...env }, routes);
  h.client.casProof = async () => cas;
  h.sent = (suffix) =>
    h.server.calls.filter(
      ({ path, init }) => init.method === 'POST' && path.endsWith(suffix)
    );
  return h;
}

describe('release ancestry token', () => {
  const config = {
    origin: 'https://deploy.tuturuuu.com',
    environment: 'production',
    project: 'apps',
  };

  test('leaves the job only for the production coordinator and only when ancestry is checked', () => {
    const env = { GH_TOKEN: TOKEN };
    assert.deepEqual(ancestryHeaders({ env, config, cas }), {
      [ANCESTRY_TOKEN_HEADER]: TOKEN,
    });
    for (const [label, change] of Object.entries({
      'no token': { env: {} },
      'another host': { origin: 'https://deploy.tuturuuu.com.evil.test' },
      'another port': { origin: 'https://deploy.tuturuuu.com:8443' },
      'plain http': { origin: 'http://deploy.tuturuuu.com' },
      staging: { environment: 'staging' },
      preview: { environment: 'preview' },
      tasks: { project: 'tasks' },
      mastermind: { project: 'mastermind' },
      'no compare-and-set': { cas: undefined },
      'first deploy': { cas: { observedCurrentSha: null } },
      'same commit': {
        cas: { ancestryProof: { ...cas.ancestryProof, status: 'identical' } },
      },
    })) {
      const { env: e = env, cas: c, ...rest } = change;
      assert.deepEqual(
        ancestryHeaders({
          env: e,
          config: { ...config, ...rest },
          cas: 'cas' in change ? c : cas,
        }),
        {},
        label
      );
    }
  });

  test('leaves an opted-in job for a dispatched release tag without a compare-and-set', () => {
    const tag = {
      GH_TOKEN: TOKEN,
      DC_RELEASE_READ_TOKEN: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/tags/release/marketing/0123456789ab',
    };
    assert.deepEqual(ancestryHeaders({ env: tag, config, cas: undefined }), {
      [ANCESTRY_TOKEN_HEADER]: TOKEN,
    });
    for (const [label, change] of Object.entries({
      'not opted in': { env: { DC_RELEASE_READ_TOKEN: 'false' } },
      'opt-in unset': { env: { DC_RELEASE_READ_TOKEN: undefined } },
      'a push': { env: { GITHUB_EVENT_NAME: 'push' } },
      'a branch': { env: { GITHUB_REF: 'refs/heads/main' } },
      'another tag': { env: { GITHUB_REF: 'refs/tags/v1.0.0' } },
      'no token': { env: { GH_TOKEN: undefined } },
      'another host': { origin: 'https://deploy.tuturuuu.com.evil.test' },
      staging: { environment: 'staging' },
      tasks: { project: 'tasks' },
      mastermind: { project: 'mastermind' },
    })) {
      const { env: e = {}, ...rest } = change;
      assert.deepEqual(
        ancestryHeaders({
          env: { ...tag, ...e },
          config: { ...config, ...rest },
          cas: undefined,
        }),
        {},
        label
      );
    }
  });

  test('a release-tag registration carries the token in its header and nowhere retained', async () => {
    const h = harness(
      {
        [`POST ${PROD}/deployments`]: [created],
        [`POST ${PROD}/deployments/:id/claim`]: [granted],
      },
      {
        DC_RELEASE_READ_TOKEN: 'true',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: 'refs/tags/release/calendar/0123456789ab',
      }
    );
    h.client.casProof = async () => undefined;
    const result = await begin(h.client, h.deps);
    assert.equal(result.publish, true);
    const [registration] = h.sent('/deployments');
    assert.equal(registration.init.headers[ANCESTRY_TOKEN_HEADER], TOKEN);
    for (const { path, init } of h.server.calls)
      assert.ok(!String(init.body ?? '').includes(TOKEN), path);
    // The state file and the step outputs (publish, deployment-id) are what
    // the job keeps; neither holds the token, and neither does the log.
    assert.ok(h.state.value);
    assert.ok(!JSON.stringify([h.logs, h.state, result]).includes(TOKEN));
  });

  test('travels in one header on registration and claim, never in a body, another call or a log', async () => {
    const h = harness({
      [`POST ${PROD}/deployments`]: [created],
      [`POST ${PROD}/deployments/:id/claim`]: [granted],
    });
    const result = await begin(h.client, h.deps);
    assert.equal(result.publish, true);
    for (const { path, init } of h.server.calls) {
      const carries = /\/deployments$|\/claim$/u.test(path);
      assert.equal(
        init.headers[ANCESTRY_TOKEN_HEADER],
        carries ? TOKEN : undefined,
        path
      );
      assert.ok(!String(init.body ?? '').includes(TOKEN), path);
      assert.equal(init.redirect, 'error');
    }
    assert.ok(!JSON.stringify([h.logs, h.state, result]).includes(TOKEN));
  });

  test('is not sent by heartbeats', async () => {
    const calls = [];
    const client = createClient({
      env: {
        ...ENVIRONMENT,
        DEPLOY_COORDINATOR_MODE: 'enforce',
        DC_PROJECT: 'calendar',
        DC_ENVIRONMENT: 'production',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://tokens.test/request',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
      },
      fetch: async (url, init) => {
        calls.push(init);
        return url.startsWith('https://tokens.test/')
          ? Response.json({ value: 'oidc' })
          : Response.json({ error: 'STALE_GRANT' }, { status: 409 });
      },
      sleep: async () => {},
      log: () => {},
    });
    await heartbeat(client, {
      now: () => 0,
      sleep: async () => {},
      readState: () => ({
        deploymentId: ID,
        grant: { attemptId: 'a', epoch: 1 },
      }),
      markFenced: () => {},
    });
    assert.equal(calls.length, 2);
    assert.ok(!JSON.stringify(calls).includes(TOKEN));
  });

  const TAG = {
    ...ENVIRONMENT,
    DEPLOY_COORDINATOR_MODE: 'enforce',
    DC_PROJECT: 'roadmap',
    DC_ENVIRONMENT: 'production',
    DC_RELEASE_READ_TOKEN: 'true',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/tags/release/roadmap/0123456789ab',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://tokens.test/request',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
  };

  async function forward(reply, change = {}) {
    const calls = [];
    const logs = [];
    let error;
    let response;
    const client = createClient({
      env: { ...TAG, ...change },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return url.startsWith('https://tokens.test/')
          ? Response.json({ value: 'oidc' })
          : reply(calls);
      },
      sleep: async () => {},
      log: (line) => logs.push(line),
    });
    try {
      response = await client.forwardCheck(
        `/deployments/${ID}/check`,
        { requireLatest: true },
        {
          deadline: 600_000,
          now: () => 0,
          fenced: () => false,
          log: (line) => logs.push(line),
        }
      );
    } catch (caught) {
      error = caught;
    }
    const checks = calls.filter(({ url }) => url.endsWith('/check'));
    return { calls, checks, logs, response, error };
  }

  test('travels on a forward check only to the coordinator, in one header', async () => {
    const run = await forward(() => Response.json({}));
    assert.equal(run.response.ok, true);
    assert.equal(run.checks.length, 1);
    for (const { url, init } of run.calls) {
      const check = url.startsWith('https://deploy.tuturuuu.com/');
      assert.equal(
        init.headers[ANCESTRY_TOKEN_HEADER],
        check ? TOKEN : undefined,
        url
      );
      assert.equal(init.redirect, 'error');
      assert.ok(!`${url}${init.body ?? ''}`.includes(TOKEN));
    }
  });

  test('stays in the job for a forward check that does not opt in', async () => {
    for (const change of [
      { DC_PROJECT: 'tasks' },
      { DC_PROJECT: 'mastermind' },
      { DC_ENVIRONMENT: 'staging' },
      { DC_RELEASE_READ_TOKEN: 'false' },
      { DC_RELEASE_READ_TOKEN: undefined },
      { GITHUB_REF: 'refs/heads/main' },
      { DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.tuturuuu.com.evil.test' },
    ]) {
      const run = await forward(() => Response.json({}), change);
      assert.equal(run.checks.length, 1);
      assert.ok(
        !JSON.stringify(run.calls).includes(TOKEN),
        JSON.stringify(change)
      );
    }
  });

  test('stays out of the log and the result when a forward check is refused', async () => {
    const denial = { error: 'FORBIDDEN', message: 'GITHUB_API_403' };
    const replies = {
      refused: () => Response.json(denial, { status: 403 }),
      echoed: () =>
        Response.json({ error: TOKEN, message: TOKEN }, { status: 403 }),
      stopped: () => Response.json({ error: 'STOPPED' }, { status: 503 }),
      redirected: () => {
        throw new TypeError('fetch failed', {
          cause: new Error('unexpected redirect'),
        });
      },
    };
    for (const [label, reply] of Object.entries(replies)) {
      const run = await forward(reply);
      assert.equal(run.checks.length, 1, label);
      assert.equal(run.response?.ok, false, label);
      assert.ok(!run.logs.join().includes(TOKEN), label);
      assert.ok(!String(run.error).includes(TOKEN), label);
      if (label !== 'echoed')
        assert.ok(!JSON.stringify(run.response).includes(TOKEN), label);
    }
  });

  test('names the real reason when GitHub needs a longer wait than the check has', async () => {
    const run = await forward(() =>
      Response.json(
        {
          error: 'FORBIDDEN',
          message: 'GITHUB_API_403',
          reachability: 'unconfirmed',
          retryAfterSeconds: 1800,
        },
        { status: 403 }
      )
    );
    assert.equal(run.response.ok, false);
    assert.equal(run.checks.length, 1);
    assert.deepEqual(run.logs, [
      'Deploy coordinator check: FORBIDDEN (GITHUB_API_403)',
      'Deploy coordinator check: GITHUB_API_403 asks for a 1800s wait with 25s left; refusing this release.',
    ]);
  });

  // A job that names a live SHA sends its token, so that token must be
  // read-only unless its project stays anonymous.
  test('is read-only in every job that requests the ancestry check', () => {
    const jobs = ancestryJobs(readWorkflows());
    for (const { name, project, permissions } of jobs)
      assert.ok(
        isReadOnly(permissions) || ANONYMOUS_ANCESTRY_PROJECTS.has(project),
        `${name}: ${JSON.stringify(permissions)}`
      );
    assert.deepEqual([...new Set(jobs.map(({ name }) => name))].sort(), [
      'mastermind-cloudflare.yaml#deploy',
      'satellite-workers-production.yaml#publish',
      'serving-worker-publish.yaml#publish',
      'tasks-cloudflare.yaml#publish',
      'wave1-native-production.yaml#publish',
    ]);
  });

  // The release-tag opt-in sends the token without a compare-and-set, so it
  // is allowed only where the token is read-only, never for a writable job
  // kept anonymous.
  test('opts in to the release-tag token only from read-only jobs', () => {
    const optedIn = ancestryJobs(readWorkflows()).filter(
      ({ releaseReadToken }) => releaseReadToken !== undefined
    );
    for (const { name, project, permissions, releaseReadToken } of optedIn) {
      assert.equal(releaseReadToken, 'true', name);
      assert.ok(
        isReadOnly(permissions),
        `${name}: ${JSON.stringify(permissions)}`
      );
      assert.ok(!ANONYMOUS_ANCESTRY_PROJECTS.has(project), name);
    }
    assert.deepEqual([...new Set(optedIn.map(({ name }) => name))].sort(), [
      'satellite-workers-production.yaml#publish',
      'serving-worker-publish.yaml#publish',
      'wave1-native-production.yaml#publish',
    ]);
  });

  test('every lease check of an opted-in job sends the token', () => {
    const workflows = readWorkflows();
    const direct = [];
    for (const [file, workflow] of Object.entries(workflows))
      for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
        const steps = job.steps ?? [];
        const name = `${file}#${id}`;
        const coordinator = steps.filter((step) =>
          /actions\/deploy-coordinator(?:@|$)/u.test(step.uses ?? '')
        );
        const optedIn = coordinator.some(
          (step) => step.with?.['release-read-token'] === 'true'
        );
        for (const step of coordinator)
          if (optedIn && ['begin', 'check'].includes(step.with.phase))
            assert.equal(step.with['release-read-token'], 'true', name);
        for (const env of [workflow.env, job.env])
          assert.equal(env?.DC_RELEASE_READ_TOKEN, undefined, name);
        for (const step of steps) {
          if (step.env?.DC_RELEASE_READ_TOKEN === undefined) continue;
          assert.ok(optedIn, name);
          // The wave-1 upload refuses the token on any other ref, so its step
          // sets both values only for a release-tag dispatch.
          const tagOnly = (value) =>
            file === 'wave1-native-production.yaml'
              ? `\${{ github.event_name == 'workflow_dispatch' && startsWith(github.ref, 'refs/tags/release/') && ${value} || '' }}`
              : undefined;
          assert.equal(
            step.env.DC_RELEASE_READ_TOKEN,
            tagOnly("'true'") ?? 'true',
            name
          );
          assert.equal(
            step.env.GH_TOKEN,
            tagOnly('github.token') ?? '${{ github.token }}',
            name
          );
          direct.push(`${name}: ${step.run}`);
        }
      }
    assert.deepEqual(direct.sort(), [
      'satellite-workers-production.yaml#publish: node scripts/ci/satellite-workers-production.mjs publish',
      'serving-worker-publish.yaml#publish: node scripts/ci/serving-workers.mjs publish "$APP" "$SOURCE_SHA" "$RUNNER_TEMP/serving-cf"',
      'wave1-native-production.yaml#publish: node scripts/ci/wave1-native-production.mjs "$APP" "$SOURCE_SHA" upload',
    ]);
  });

  test('the read-only rule rejects every writable or unstated permission', () => {
    assert.ok(isReadOnly({ contents: 'read', 'id-token': 'write' }));
    assert.ok(!isReadOnly({ contents: 'read', deployments: 'write' }));
    for (const permissions of ['write-all', undefined, null])
      assert.ok(!isReadOnly(permissions));
    const step = {
      uses: './.github/actions/deploy-coordinator',
      with: { 'observed-current-sha': 'x', project: 'apps' },
    };
    const [inherited, own] = ancestryJobs({
      'w.yaml': {
        permissions: { contents: 'write' },
        jobs: {
          inherited: { steps: [step] },
          own: { permissions: { contents: 'read' }, steps: [step] },
          other: { steps: [{ run: 'true' }] },
        },
      },
    });
    assert.ok(!isReadOnly(inherited.permissions));
    assert.ok(isReadOnly(own.permissions));
  });
});

// Node has no YAML parser; the pinned Bun reads quoting and flow style alike.
function readWorkflows() {
  const result = spawnSync(
    'bun',
    [
      '-e',
      `const { readdirSync } = require('node:fs');
       const dir = '.github/workflows/'; const out = {};
       for (const file of readdirSync(dir).filter((name) => /\\.ya?ml$/.test(name)))
         out[file] = Bun.YAML.parse(await Bun.file(dir + file).text());
       console.log(JSON.stringify(out));`,
    ],
    {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function ancestryJobs(workflows) {
  return Object.entries(workflows).flatMap(([file, workflow]) =>
    Object.entries(workflow.jobs ?? {}).flatMap(([id, job]) =>
      (job.steps ?? [])
        .filter(
          (step) =>
            /actions\/deploy-coordinator(?:@|$)/u.test(step.uses ?? '') &&
            (step.with?.['observed-current-sha'] !== undefined ||
              step.with?.['release-read-token'] !== undefined)
        )
        .map((step) => ({
          name: `${file}#${id}`,
          project: step.with.project,
          releaseReadToken: step.with['release-read-token'],
          permissions: job.permissions ?? workflow.permissions,
        }))
    )
  );
}

// An unstated permission block falls back to the repository default, which a
// workflow file cannot prove is read-only.
const isReadOnly = (permissions) =>
  typeof permissions === 'object' &&
  permissions !== null &&
  Object.entries(permissions).every(
    ([scope, level]) => scope === 'id-token' || level !== 'write'
  );

describe('unconfirmed ancestry', () => {
  test('waits for the time GitHub names, then continues once confirmed', async () => {
    const h = harness({
      [`POST ${PROD}/deployments`]: [unconfirmed(120), created],
      [`POST ${PROD}/deployments/:id/claim`]: [unconfirmed(5), granted],
    });
    assert.equal((await begin(h.client, h.deps)).publish, true);
    assert.deepEqual(h.slept, [120_000, 5_000]);
    assert.match(
      h.logs[0],
      /GITHUB_API_403; with a token, limit 1000, remaining 0, resets 2026-12-17T09:00:00\.000Z\); asking again in 120s \(try 2 of 3\)/u
    );
  });

  test('refuses after three tries, without registering or publishing', async () => {
    const h = harness({ [`POST ${PROD}/deployments`]: [unconfirmed(5)] });
    await assert.rejects(
      begin(h.client, h.deps),
      /registration failed \(403 NOT_DESCENDANT GITHUB_API_403\)/u
    );
    assert.equal(h.sent('/deployments').length, 3);
    assert.deepEqual(h.slept, [5_000, 5_000]);
    assert.equal(h.state.value, null);
  });

  test('refuses at once when GitHub resets too late, gives no hint or sends an unusable one', async () => {
    for (const hint of [781, 3600, undefined, 0, -1, 1.5, '60', null]) {
      const h = harness({ [`POST ${PROD}/deployments`]: [unconfirmed(hint)] });
      await assert.rejects(begin(h.client, h.deps), REFUSED);
      assert.equal(h.sent('/deployments').length, 1, String(hint));
      assert.deepEqual(h.slept, []);
      assert.match(h.logs[0], /refusing this release/u);
    }
  });

  test('shares one fifteen-minute budget between registration and claim and closes the record', async () => {
    const h = harness({
      [`POST ${PROD}/deployments`]: [unconfirmed(600), created],
      [`POST ${PROD}/deployments/:id/claim`]: [unconfirmed(301)],
      [`POST ${PROD}/deployments/:id/skip`]: [{ body: {} }],
    });
    await assert.rejects(begin(h.client, h.deps), REFUSED);
    assert.deepEqual(h.slept, [600_000]);
    assert.deepEqual(JSON.parse(h.sent('/skip')[0].init.body), {
      reason: 'ANCESTRY_UNCONFIRMED',
    });
    assert.equal(h.state.value, null);
  });

  test('counts time spent in requests and stops before the total elapses', async () => {
    const h = harness({ [`POST ${PROD}/deployments`]: [unconfirmed(400)] });
    const { post } = h.client;
    h.client.post = async (...args) => {
      await h.deps.sleep(48_000);
      return post(...args);
    };
    await assert.rejects(begin(h.client, h.deps), REFUSED);
    assert.deepEqual(h.slept, [48_000, 400_000, 48_000]);
    assert.ok(h.deps.now() <= ANCESTRY_LIMITS.totalMs);
  });

  test('does not count time spent waiting for a busy lane', async () => {
    const h = harness({
      [`POST ${PROD}/deployments`]: [created],
      [`POST ${PROD}/deployments/:id/claim`]: [
        ...Array.from({ length: 6 }, () => ({
          body: { decision: 'wait', retryAfterSeconds: 180 },
        })),
        unconfirmed(120),
        granted,
      ],
    });
    assert.equal((await begin(h.client, h.deps)).publish, true);
    assert.equal(h.slept.at(-1), 120_000);
  });

  test('never waits past the queue limit', async () => {
    const h = harness(
      { [`POST ${PROD}/deployments`]: [unconfirmed(61)] },
      { DC_MAX_WAIT_MINUTES: '1' }
    );
    await assert.rejects(begin(h.client, h.deps), REFUSED);
    assert.deepEqual(h.slept, []);
  });

  test('does not retry a confirmed non-descendant or the refusal of an older coordinator', async () => {
    for (const message of ['NOT_DESCENDANT', 'GITHUB_API_403']) {
      const h = harness({
        [`POST ${PROD}/deployments`]: [
          { status: 403, body: { error: 'NOT_DESCENDANT', message } },
        ],
      });
      await assert.rejects(
        begin(h.client, h.deps),
        /registration failed \(403 NOT_DESCENDANT/u
      );
      assert.equal(h.sent('/deployments').length, 1);
    }
  });

  test('prints only known fields from the refusal', async () => {
    const answer = unconfirmed();
    answer.body.message = `x\n::set-output name=publish::true`;
    answer.body.github.limit = '\n::error::';
    const h = harness({ [`POST ${PROD}/deployments`]: [answer] });
    await assert.rejects(begin(h.client, h.deps), REFUSED);
    assert.doesNotMatch(h.logs.join(''), /::|\n/u);
  });

  test('keeps a multi-line refusal on one line of real stderr', () => {
    const reply = JSON.stringify({
      error: 'NOT_DESCENDANT',
      message: 'x\n::error::forged\r\n::set-output name=publish::true',
    });
    const preload = `globalThis.fetch = async (url) => url.startsWith('https://tokens.test/')
      ? Response.json({ value: 'oidc' })
      : new Response(${JSON.stringify(reply)}, { status: 403 });`;
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(preload)}`,
        fileURLToPath(
          new URL('./deploy-coordinator-client.mjs', import.meta.url)
        ),
        'begin',
      ],
      { encoding: 'utf8', env: { ...ENV, RUNNER_TEMP: tmpdir() } }
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /^registration failed \(403 NOT_DESCENDANT x /u
    );
    assert.equal(result.stderr.trimEnd().split(/\r|\n/u).length, 1);
  });
});
