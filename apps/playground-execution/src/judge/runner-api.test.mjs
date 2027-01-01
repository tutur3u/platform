import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import { command, payload, RUN } from './test-support.mjs';

const { runnerApi, RunnerRejected } = await import('./runner-api.ts');
const ORIGIN = 'https://web.example';

function api(respond, token = 'token') {
  const requests = [];
  return {
    requests,
    api: runnerApi(ORIGIN, token, async (request) => {
      requests.push(request);
      return respond(request);
    }),
  };
}

test('every request carries the token to the one origin and stops at redirects', async () => {
  const { api: runner, requests } = api((request) =>
    request.url.endsWith('/poll')
      ? Response.json({ jobs: [] })
      : Response.json({})
  );
  await runner.heartbeat({ ready: true, languages: ['python'], reason: null });
  await runner.poll();
  await runner.result(RUN(1), '{}');
  await runner.complete(RUN(1), true);
  assert.equal(requests.length, 4);
  for (const request of requests) {
    assert.equal(new URL(request.url).origin, ORIGIN);
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.get('X-Devbox-Runner-Token'), 'token');
    assert.equal(request.url.includes('token'), false);
  }
  const { capabilities } = await requests[0].json();
  assert.equal(capabilities.executionMode, 'judge-only');
  assert.deepEqual(capabilities.judge, {
    ready: true,
    languages: ['python'],
    reason: null,
  });
  assert.deepEqual(await requests[2].json(), {
    runId: RUN(1),
    events: [{ eventType: 'judge_result', message: '{}' }],
  });
  assert.deepEqual(await requests[3].json(), {
    runId: RUN(1),
    completion: { exitCode: 0, status: 'succeeded' },
  });
});

test('an unusable origin or a missing token sends nothing', async () => {
  for (const origin of ['http://web.example', 'https://web.example/path'])
    assert.throws(() => runnerApi(origin, 'token'));
  const { api: runner, requests } = api(() => Response.json({}), '');
  await assert.rejects(runner.poll(), RunnerRejected);
  assert.equal(requests.length, 0);
});

test('answers are told apart: accepted, gone, refused, rejected, try again', async () => {
  for (const [status, answer] of [
    [200, 'accepted'],
    [404, 'gone'],
    [400, 'refused'],
    [413, 'refused'],
  ]) {
    const { api: runner } = api(() => new Response('{}', { status }));
    assert.equal(await runner.result(RUN(1), '{}'), answer);
    assert.equal(await runner.complete(RUN(1), false), answer);
  }
  for (const status of [401, 403]) {
    const { api: runner } = api(() => new Response(null, { status }));
    await assert.rejects(runner.complete(RUN(1), true), RunnerRejected);
  }
  for (const status of [302, 429, 500, 503]) {
    const { api: runner } = api(() => new Response(null, { status }));
    await assert.rejects(runner.complete(RUN(1), true));
    await assert.rejects(runner.poll());
    await assert.rejects(
      runner.heartbeat({ ready: false, languages: [], reason: null })
    );
  }
});

test('a polled job keeps its run id even when the command is unusable', async () => {
  const job = { runId: RUN(1), leaseId: RUN(2), env: {}, timeoutSeconds: 1500 };
  const good = api(() =>
    Response.json({ jobs: [{ ...job, command: command(payload()) }] })
  );
  assert.deepEqual(await good.api.poll(), {
    runId: RUN(1),
    command: command(payload()),
    timeoutSeconds: 1500,
  });
  const bad = api(() => Response.json({ jobs: [{ ...job, command: 7 }] }));
  assert.deepEqual((await bad.api.poll()).command, []);
  const large = api(() =>
    Response.json({ jobs: [{ ...job, command: ['x'.repeat(300_000)] }] })
  );
  await assert.rejects(large.api.poll());
});
