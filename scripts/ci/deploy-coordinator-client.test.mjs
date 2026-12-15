import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  attach,
  begin,
  finish,
  heartbeat,
  qualifiedAncestry,
  readConfig,
} from './deploy-coordinator-client.mjs';
import { ENV, run } from './deploy-coordinator-client-fixture.mjs';
import { matchesProductionGrant } from './deploy-coordinator-grant-policy.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const PROD = '/v1/projects/calendar/environments/production';
const created = (status = 'queued') => ({
  body: { deployment: { id: ID, status }, created: true },
});
const candidateSha = 'a'.repeat(40);
const liveSha = 'b'.repeat(40);
const queuedSha = 'c'.repeat(40);
const upskiiEnv = {
  DC_PROJECT: 'upskii',
  GITHUB_SHA: candidateSha,
  DC_UPSKII_LIVE_SHA: liveSha,
  DC_ARTIFACT_KIND: 'actions',
  DC_ARTIFACT_ID: 'receipt',
  DC_ARTIFACT_DIGEST: `sha256:${'d'.repeat(64)}`,
};
const readyQueue = { body: { currentSha: liveSha, queuedShas: [queuedSha] } };
function upskiiGit(args) {
  if (args[1] === 'HEAD') return { status: 0, stdout: candidateSha };
  if (args[1] === '--is-shallow-repository')
    return { status: 0, stdout: 'false' };
  return { status: args[2] === candidateSha && args[3] === liveSha ? 1 : 0 };
}

const grant = {
  jobId: ID,
  attemptId: 'attempt-1',
  workerId: '42:1:deploy',
  epoch: 3,
  targetLockId: 'calendar:production:default',
  stopRevision: 0,
  leaseDeadline: '2026-11-20T12:05:00.000Z',
};

describe('deploy coordinator client', () => {
  test('defaults to off and never calls the network', async () => {
    assert.equal(readConfig({}).mode, 'off');
    assert.equal(readConfig({ DEPLOY_COORDINATOR_MODE: 'yes' }).mode, 'off');
    const h = run({ DEPLOY_COORDINATOR_MODE: '' }, {});
    assert.deepEqual(await begin(h.client, h.deps), {
      publish: true,
      deploymentId: '',
      grant: null,
    });
    assert.equal(h.server.calls.length, 0);
  });

  test('registers, waits for the lane and starts the heartbeat', async () => {
    const h = run(
      {},
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          { body: { decision: 'wait', retryAfterSeconds: 5, blockedBy: 'x' } },
          { body: { decision: 'granted', grant } },
        ],
      }
    );
    const result = await begin(h.client, h.deps);
    assert.deepEqual(result, { publish: true, deploymentId: ID, grant });
    assert.deepEqual(h.slept, [30_000]);
    assert.equal(h.state.heartbeats, 1);
    assert.deepEqual(h.state.value.grant, grant);
    const claim = h.server.calls.find((call) => call.path.endsWith('/claim'));
    assert.equal(claim.init.headers.Authorization, 'Bearer oidc-token');
    assert.deepEqual(JSON.parse(claim.init.body), { workerId: '42:1:deploy' });
  });

  test('backs claim polls off to the cap', async () => {
    const wait = {
      body: { decision: 'wait', retryAfterSeconds: 60, blockedBy: 'x' },
    };
    const h = run(
      { DC_MAX_WAIT_MINUTES: '30' },
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          wait,
          wait,
          wait,
          wait,
          wait,
          { body: { decision: 'granted', grant } },
        ],
      }
    );
    assert.equal((await begin(h.client, h.deps)).publish, true);
    assert.deepEqual(h.slept, [60_000, 60_000, 120_000, 180_000, 180_000]);
  });

  test('skips publication when superseded or held in enforce mode', async () => {
    const superseded = run(
      {},
      {
        [`POST ${PROD}/deployments`]: [created('superseded')],
      }
    );
    assert.equal(
      (await begin(superseded.client, superseded.deps)).publish,
      false
    );

    const held = run(
      {},
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          {
            body: {
              decision: 'held',
              retryAfterSeconds: 20,
              reason: 'rollback:x',
            },
          },
        ],
        [`POST ${PROD}/deployments/:id/skip`]: [
          { body: { status: 'cancelled' } },
        ],
      }
    );
    assert.equal((await begin(held.client, held.deps)).publish, false);
    const skip = held.server.calls.find((call) => call.path.endsWith('/skip'));
    assert.deepEqual(JSON.parse(skip.init.body), { reason: 'SKIPPED_HELD' });
  });

  test('observe mode never blocks and closes a record it cannot claim', async () => {
    const h = run(
      { DEPLOY_COORDINATOR_MODE: 'observe' },
      {
        [`POST ${PROD}/deployments`]: [created('superseded')],
      }
    );
    assert.equal((await begin(h.client, h.deps)).publish, true);
    assert.match(
      h.logs.join('\n'),
      /::warning title=Deployment coordinator bypass::/
    );
    const busy = run(
      { DEPLOY_COORDINATOR_MODE: 'observe' },
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          {
            body: {
              decision: 'stopped',
              retryAfterSeconds: 20,
              stopRevision: 1,
            },
          },
        ],
        [`POST ${PROD}/deployments/:id/skip`]: [{ body: {} }],
      }
    );
    assert.equal((await begin(busy.client, busy.deps)).publish, true);
    assert.deepEqual(busy.slept, []);
    const held = run(
      { DEPLOY_COORDINATOR_MODE: 'observe' },
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          { body: { decision: 'held', retryAfterSeconds: 20, reason: null } },
        ],
        [`POST ${PROD}/deployments/:id/skip`]: [{ body: {} }],
      }
    );
    assert.equal((await begin(held.client, held.deps)).publish, true);
    const heldSkip = held.server.calls.find((call) =>
      call.path.endsWith('/skip')
    );
    assert.deepEqual(JSON.parse(heldSkip.init.body), {
      reason: 'PUBLISHED_UNCOORDINATED',
    });
    const closed = busy.server.calls.find((call) =>
      call.path.endsWith('/skip')
    );
    assert.deepEqual(JSON.parse(closed.init.body), {
      reason: 'PUBLISHED_UNCOORDINATED',
    });
  });

  test('annotates observe-only production bypasses and escapes the reason', async () => {
    const outage = {
      status: 429,
      body: { error: 'BUDGET_EXHAUSTED', message: '100%\r\nnext line' },
    };
    const routes = { [`POST ${PROD}/deployments`]: [outage] };
    const observe = run({ DEPLOY_COORDINATOR_MODE: 'observe' }, routes);
    assert.equal((await begin(observe.client, observe.deps)).publish, true);
    assert.equal(observe.logs.length, 1);
    assert.match(
      observe.logs[0],
      /^::warning title=Deployment coordinator bypass::.*100%25%0D%0Anext line/
    );
    assert.doesNotMatch(observe.logs[0], /[\r\n]/);
    const enforce = run({}, routes);
    await assert.rejects(
      begin(enforce.client, enforce.deps),
      /registration failed/
    );
    assert.deepEqual(enforce.logs, []);
  });

  test('retains the staging fallback when production grants are mandatory', async () => {
    const h = run(
      { DC_ENVIRONMENT: 'staging', ACTIONS_ID_TOKEN_REQUEST_URL: '' },
      {}
    );
    assert.deepEqual(await begin(h.client, h.deps), {
      publish: true,
      deploymentId: '',
      grant: null,
    });
    assert.doesNotMatch(
      h.logs.join('\n'),
      /::warning title=Deployment coordinator bypass::/
    );
  });

  for (const project of [
    'database',
    'discord-modal',
    'worlds',
    'chat',
    'cms',
    'forms',
    'pay',
    'inventory',
  ]) {
    test(`${project} production requires a live coordinator lease`, async () => {
      const target = PROD.replace('/calendar/', `/${project}/`);
      for (const registration of [created(), { status: 503, body: {} }]) {
        const h = run(
          { DC_PROJECT: project },
          {
            [`POST ${target}/deployments`]: [registration],
            [`POST ${target}/deployments/:id/claim`]: [
              { status: 503, body: {} },
            ],
          }
        );
        await assert.rejects(
          begin(h.client, h.deps),
          /registration failed|claim failed/
        );
        assert.equal(h.state.value, null);
        assert.equal(h.state.heartbeats, 0);
      }
    });
  }

  test('Upskii production enforce requires a grant even before the first wait', async () => {
    const upskii = PROD.replace('/calendar/', '/upskii/');
    const env = upskiiEnv;
    for (const [registration, claim, reason] of [
      [
        { status: 503, body: { error: 'COORDINATOR_OFF' } },
        null,
        /registration failed/,
      ],
      [
        { status: 429, body: { error: 'BUDGET_EXHAUSTED' } },
        null,
        /registration failed/,
      ],
      [
        created(),
        { status: 503, body: { error: 'COORDINATOR_OFF' } },
        /claim failed/,
      ],
    ]) {
      const h = run(
        env,
        {
          [`POST ${upskii}/deployments`]: [registration],
          ...(claim && {
            [`GET ${upskii}/ready`]: [readyQueue],
            [`POST ${upskii}/deployments/:id/claim`]: [claim],
          }),
        },
        upskiiGit
      );
      await assert.rejects(begin(h.client, h.deps), reason);
      assert.equal(h.state.value, null);
      assert.equal(h.state.heartbeats, 0);
      assert.ok(h.server.calls.length <= 8);
      assert.ok(!h.server.calls.some((call) => call.path.endsWith('/skip')));
    }
  });

  test('Upskii observe rejects a mismatched grant before starting a heartbeat', async () => {
    const upskii = PROD.replace('/calendar/', '/upskii/');
    const valid = { ...grant, targetLockId: 'upskii:production:default' };
    for (const candidate of [
      grant,
      { ...valid, jobId: 'other' },
      { ...valid, workerId: 'other' },
      valid,
    ]) {
      const h = run(
        { ...upskiiEnv, DEPLOY_COORDINATOR_MODE: 'observe' },
        {
          [`POST ${upskii}/deployments`]: [created()],
          [`GET ${upskii}/ready`]: [readyQueue],
          [`POST ${upskii}/deployments/:id/claim`]: [
            { body: { decision: 'granted', grant: candidate } },
          ],
        },
        upskiiGit
      );
      const result = await begin(h.client, h.deps);
      assert.equal(result.publish, true);
      assert.equal(h.state.heartbeats, candidate === valid ? 1 : 0);
      if (candidate === valid) {
        assert.deepEqual(result.grant, valid);
      } else {
        assert.equal(result.grant, null);
        assert.equal(h.state.value, null);
        assert.match(
          h.logs.join('\n'),
          /::warning title=Deployment coordinator bypass::lease setup failed/
        );
      }
    }
  });

  test('Upskii submits only sealed qualification and computed ancestry', async () => {
    const upskii = PROD.replace('/calendar/', '/upskii/');
    const h = run(
      upskiiEnv,
      {
        [`POST ${upskii}/deployments`]: [created()],
        [`GET ${upskii}/ready`]: [readyQueue],
        [`POST ${upskii}/deployments/:id/claim`]: [
          {
            body: {
              decision: 'granted',
              grant: { ...grant, targetLockId: 'upskii:production:default' },
            },
          },
        ],
      },
      upskiiGit
    );
    const result = await begin(h.client, h.deps);
    assert.equal(result.publish, true);
    const calls = h.server.calls.filter((call) => call.path.startsWith(upskii));
    assert.deepEqual(
      calls.map((call) => call.init.method),
      ['POST', 'GET', 'POST']
    );
    assert.deepEqual(JSON.parse(calls[0].init.body).artifact, {
      kind: 'actions',
      id: 'receipt',
      digest: upskiiEnv.DC_ARTIFACT_DIGEST,
    });
    assert.deepEqual(JSON.parse(calls[2].init.body).proof, {
      liveSha,
      ancestors: [liveSha, queuedSha],
      coveredByLive: false,
    });
    assert.equal(calls[2].init.redirect, 'error');
  });

  test('a downstream Upskii job recovers the same grant without sharing credentials', async () => {
    const upskii = PROD.replace('/calendar/', '/upskii/');
    const recovered = { ...grant, targetLockId: 'upskii:production:default' };
    const env = {
      ...upskiiEnv,
      DC_DEPLOYMENT_ID: ID,
      GITHUB_JOB: 'migrate-d1',
    };
    const h = run(env, {
      [`POST ${upskii}/deployments/:id/attach`]: [{ body: recovered }],
    });
    await attach(h.client, h.deps);
    assert.equal(h.state.heartbeats, 1);
    assert.equal(h.state.value.grant.attemptId, grant.attemptId);
    assert.deepEqual(JSON.parse(h.server.calls.at(-1).init.body), {});
    const stopped = run(env, {
      [`POST ${upskii}/deployments/:id/attach`]: [
        { status: 503, body: { error: 'STOPPED' } },
      ],
    });
    await assert.rejects(attach(stopped.client, stopped.deps), /STOPPED/);
    assert.equal(stopped.state.value, null);
    assert.equal(stopped.state.heartbeats, 0);
    const insecure = run(
      { ...env, DEPLOY_COORDINATOR_ORIGIN: 'http://coordinator.test' },
      {}
    );
    await assert.rejects(
      attach(insecure.client, insecure.deps),
      /must be HTTPS/
    );
    assert.equal(insecure.server.calls.length, 0);
  });

  test('qualification rejects stale live readback and incomplete history', () => {
    const input = {
      candidateSha,
      liveSha,
      recordedSha: liveSha,
      queuedShas: [queuedSha],
    };
    assert.throws(
      () => qualifiedAncestry({ ...input, recordedSha: queuedSha }, upskiiGit),
      /LIVE_SHA_NEEDS_RECONCILIATION/
    );
    assert.throws(
      () =>
        qualifiedAncestry(input, (args) =>
          args[1] === '--is-shallow-repository'
            ? { status: 0, stdout: 'true' }
            : upskiiGit(args)
        ),
      /QUALIFICATION_REQUIRES_EXACT_FULL_CHECKOUT/
    );
    assert.deepEqual(
      qualifiedAncestry(input, (args) =>
        args[0] === 'merge-base' ? { status: 0 } : upskiiGit(args)
      ),
      { liveSha, ancestors: [], coveredByLive: true }
    );
  });

  test('fails closed on production outages and budgets, and blocks a durable stop', async () => {
    const legacy = { DC_PROJECT: 'legacy-fixture' };
    const legacyProd = '/v1/projects/legacy-fixture/environments/production';
    const outage = run(legacy, {
      [`POST ${legacyProd}/deployments`]: [new Error('ECONNRESET')],
    });
    await assert.rejects(
      begin(outage.client, outage.deps),
      /registration failed/
    );
    assert.equal(
      outage.server.calls.filter((call) => call.path.endsWith('/deployments'))
        .length,
      3
    );
    assert.deepEqual(outage.slept, [1_000, 2_000]);

    const budget = run(legacy, {
      [`POST ${legacyProd}/deployments`]: [
        { status: 429, body: { error: 'BUDGET_EXHAUSTED' } },
      ],
    });
    await assert.rejects(
      begin(budget.client, budget.deps),
      /registration failed/
    );
    assert.equal(
      budget.server.calls.filter((c) => !c.path.startsWith('/request')).length,
      1
    );

    const stopped = run(
      {},
      {
        [`POST ${PROD}/deployments`]: [created()],
        [`POST ${PROD}/deployments/:id/claim`]: [
          {
            body: {
              decision: 'stopped',
              retryAfterSeconds: 60,
              stopRevision: 1,
            },
          },
        ],
        [`POST ${PROD}/deployments/:id/skip`]: [{ body: {} }],
      }
    );
    await assert.rejects(
      begin(stopped.client, stopped.deps),
      /PRODUCTION_STOPPED/
    );
    assert.ok(stopped.server.calls.some((call) => call.path.endsWith('/skip')));
    assert.equal(
      stopped.slept.reduce((sum, ms) => sum + ms, 0) <= 120_000,
      true
    );

    const noToken = run(
      { ACTIONS_ID_TOKEN_REQUEST_URL: '', ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' },
      {}
    );
    await assert.rejects(begin(noToken.client, noToken.deps), /NO_ID_TOKEN/);
    assert.equal(noToken.server.calls.length, 0);
  });

  test('blocks a busy production lane at the deadline or on loss of contact', async () => {
    const wait = { body: { decision: 'wait', retryAfterSeconds: 180 } };
    const unavailable = { status: 503, body: { error: 'UNAVAILABLE' } };
    for (const [responses, minutes, reason] of [
      [[wait], '2', 'PRODUCTION_QUEUE_TIMEOUT'],
      [[wait, unavailable], '10', 'QUEUE_CLAIM_UNAVAILABLE'],
      [[wait, { body: null }], '10', 'QUEUE_CLAIM_UNAVAILABLE'],
    ]) {
      const h = run(
        { DC_MAX_WAIT_MINUTES: minutes },
        {
          [`POST ${PROD}/deployments`]: [created()],
          [`POST ${PROD}/deployments/:id/claim`]: responses,
          [`POST ${PROD}/deployments/:id/skip`]: [{ body: {} }],
        }
      );
      await assert.rejects(begin(h.client, h.deps), { message: reason });
      assert.equal(h.state.heartbeats, 0);
      assert.ok(h.server.calls.some((call) => call.path.endsWith('/skip')));
      assert.doesNotMatch(h.logs.join('\n'), /publishing without/);
    }
  });

  test('blocks lease setup failure and releases a usable grant', async () => {
    for (const payload of [{ ...grant, epoch: null }, grant]) {
      const h = run(
        {},
        {
          [`POST ${PROD}/deployments`]: [created()],
          [`POST ${PROD}/deployments/:id/claim`]: [
            { body: { decision: 'granted', grant: payload } },
          ],
          [`POST ${PROD}/deployments/:id/complete`]: [{ body: {} }],
        }
      );
      await assert.rejects(
        begin(h.client, {
          ...h.deps,
          writeState: () => {
            throw new Error('write failed');
          },
        }),
        /LEASE_SETUP_FAILED/
      );
      assert.equal(h.state.heartbeats, 0);
      const completion = h.server.calls.find((call) =>
        call.path.endsWith('/complete')
      );
      if (payload.epoch === null) {
        assert.equal(completion, undefined);
      } else {
        assert.deepEqual(JSON.parse(completion.init.body), {
          grant: { attemptId: grant.attemptId, epoch: grant.epoch },
          outcome: 'failed',
          failureReason: 'LEASE_SETUP_FAILED',
        });
      }
    }
  });

  test('heartbeat fences itself once failures outlast the lease', async () => {
    const h = run(
      {},
      {
        [`POST ${PROD}/deployments/:id/heartbeat`]: [
          { status: 503, body: { error: 'UNAVAILABLE' } },
        ],
      }
    );
    let fenced = null;
    const result = await heartbeat(h.client, {
      now: h.deps.now,
      sleep: h.deps.sleep,
      readState: () => ({ deploymentId: ID, grant }),
      markFenced: (code) => {
        fenced = code;
      },
    });
    assert.equal(result, 'fenced');
    assert.equal(fenced, 'LEASE_LAPSED');
    const calls = h.server.calls.filter((call) =>
      call.path.endsWith('/heartbeat')
    ).length;
    assert.ok(calls <= 30, String(calls));
  });

  test('heartbeat stops on refusal and records the fence', async () => {
    const h = run(
      {},
      {
        [`POST ${PROD}/deployments/:id/heartbeat`]: [
          { body: grant },
          { status: 503, body: { error: 'UNAVAILABLE' } },
          { status: 503, body: { error: 'UNAVAILABLE' } },
          { status: 503, body: { error: 'UNAVAILABLE' } },
          { status: 409, body: { error: 'LEASE_EXPIRED' } },
        ],
      }
    );
    let fenced = null;
    const result = await heartbeat(h.client, {
      now: h.deps.now,
      sleep: h.deps.sleep,
      readState: () => ({ deploymentId: ID, grant }),
      markFenced: (code) => {
        fenced = code;
      },
    });
    assert.equal(result, 'fenced');
    assert.equal(fenced, 'LEASE_EXPIRED');
    assert.deepEqual(h.slept, [240_000, 240_000, 1_000, 2_000, 60_000]);

    const done = run({}, {});
    assert.equal(
      await heartbeat(done.client, {
        now: done.deps.now,
        sleep: done.deps.sleep,
        readState: () => null,
        markFenced: () => assert.fail('not fenced'),
      }),
      'finished'
    );
  });

  test('finish reports the job outcome with the grant', async () => {
    for (const [jobStatus, outcome] of [
      ['success', 'succeeded'],
      ['failure', 'failed'],
      ['cancelled', 'failed'],
    ]) {
      const h = run(
        {
          DC_JOB_STATUS: jobStatus,
          DC_URL: 'https://calendar.tuturuuu.com',
          DC_ARTIFACT_ID: 'dpl_1',
          DC_ARTIFACT_KIND: 'vercel',
        },
        {
          [`POST ${PROD}/deployments/:id/complete`]: [
            { body: { status: outcome } },
          ],
        }
      );
      let stopped = null;
      let removed = false;
      assert.equal(
        await finish(h.client, {
          readState: () => ({ deploymentId: ID, grant, pid: 7 }),
          removeState: () => {
            removed = true;
          },
          stopHeartbeat: (state) => {
            stopped = state.pid;
          },
        }),
        outcome
      );
      assert.equal(stopped, 7);
      assert.equal(removed, true);
      const call = h.server.calls.find((entry) =>
        entry.path.endsWith('/complete')
      );
      assert.deepEqual(JSON.parse(call.init.body), {
        grant: { attemptId: 'attempt-1', epoch: 3 },
        outcome,
        url: 'https://calendar.tuturuuu.com',
        artifact: { kind: 'vercel', id: 'dpl_1', digest: null },
        failureReason: outcome === 'failed' ? 'JOB_FAILED' : null,
      });
    }
  });

  test('preview registration sends the preview ref and sha', async () => {
    const h = run(
      {
        DC_ENVIRONMENT: 'preview',
        DC_LANE: 'feature/x',
        DC_SHA: 'a'.repeat(40),
      },
      {
        '/v1/projects/calendar/environments/preview/deployments': [],
        'POST /v1/projects/calendar/environments/preview/deployments': [
          created('superseded'),
        ],
      }
    );
    await begin(h.client, h.deps);
    const call = h.server.calls.find((entry) =>
      entry.path.endsWith('/deployments')
    );
    assert.deepEqual(JSON.parse(call.init.body), {
      plan: null,
      sha: 'a'.repeat(40),
      lane: 'feature/x',
    });
  });
});
test('an unavailable coordinator refuses a Serving Worker grant in enforce mode', async () => {
  const outage = run(
    { DC_PROJECT: 'learn' },
    {
      'POST /v1/projects/learn/environments/production/deployments': [
        new Error('ECONNRESET'),
      ],
    }
  );
  await assert.rejects(
    begin(outage.client, outage.deps),
    /registration failed/
  );
});

describe('protected desktop publication', () => {
  const env = { DC_PROJECT: 'desktop-beta' };
  const path = '/v1/projects/desktop-beta/environments/production/deployments';
  const desktop = { ...grant, targetLockId: 'desktop-beta:production:default' };

  test('desktop grant binding cannot be weakened by observe mode', () => {
    const config = { ...readConfig({ ...ENV, ...env }), mode: 'observe' };
    assert.equal(matchesProductionGrant(config, desktop, ID), true);
    for (const mismatch of [
      grant,
      { ...desktop, jobId: 'other' },
      { ...desktop, workerId: 'other' },
    ]) {
      assert.equal(matchesProductionGrant(config, mismatch, ID), false);
    }
    assert.throws(
      () => readConfig({ ...ENV, ...env, DEPLOY_COORDINATOR_MODE: 'observe' }),
      /Desktop requires production enforcement/
    );
  });

  test('rejects disabled enforcement and other environments', () => {
    for (const mode of ['off', 'observe', '', 'invalid'])
      assert.throws(() =>
        readConfig({ ...ENV, ...env, DEPLOY_COORDINATOR_MODE: mode })
      );
    assert.throws(() =>
      readConfig({ ...ENV, ...env, DC_ENVIRONMENT: 'staging' })
    );
  });

  test('registration or claim failure cannot publish', async () => {
    const refused = { status: 403, body: { error: 'FORBIDDEN' } };
    for (const routes of [
      { [`POST ${path}`]: [refused] },
      { [`POST ${path}`]: [{ body: { deployment: { id: '' } } }] },
      {
        [`POST ${path}`]: [created()],
        [`POST ${path}/:id/claim`]: [refused],
      },
    ]) {
      const h = run(env, routes);
      await assert.rejects(
        begin(h.client, h.deps),
        /registration failed|deployment ID|claim failed/
      );
      assert.equal(h.state.value, null);
      assert.equal(h.state.heartbeats, 0);
    }
  });

  test('binds the grant to the deployment, worker and lane', async () => {
    const acquire = (value) =>
      run(env, {
        [`POST ${path}`]: [created()],
        [`POST ${path}/:id/claim`]: [
          { body: { decision: 'granted', grant: value } },
        ],
        [`POST ${path}/:id/complete`]: [{ body: {} }],
      });
    for (const mismatch of [
      grant,
      { ...desktop, jobId: 'other' },
      { ...desktop, workerId: 'other' },
    ]) {
      const h = acquire(mismatch);
      await assert.rejects(begin(h.client, h.deps), /LEASE_SETUP_FAILED/);
      assert.equal(h.state.value, null);
    }
    const h = acquire(desktop);
    assert.deepEqual(await begin(h.client, h.deps), {
      publish: true,
      deploymentId: ID,
      grant: desktop,
    });
    assert.equal(h.state.heartbeats, 1);
  });
});
