import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  FLAG,
  flagState,
  judgeFlag,
  judgeLookup,
  run,
  WORKERS,
} from './finance-instruments-readback.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);
const workflow = readWorkflow('finance-instruments-readback.yaml');

// Built at run time so no key-shaped literal is committed.
const secret = ['sb', 'secret', 'fixture'].join('_');
const publishable = ['sb', 'publishable', 'fixture'].join('_');
const readToken = ['read', 'fixture'].join('-');
const refused = JSON.stringify({ code: '42501', message: 'private detail' });
const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';
const other = { name: 'OTHER', type: 'plain_text', text: 'private-value' };
const flag = (binding) => [other, { name: FLAG, ...binding }];
const reply = (status, body) => ({
  status,
  text: async () => body,
  json: async () => JSON.parse(body),
});

async function capture(args, env, fetchImpl) {
  const lines = [];
  const code = await run({
    args,
    env,
    fetchImpl,
    log: (line) => lines.push(line),
  });
  const output = lines.join('\n');
  for (const hidden of [
    secret,
    publishable,
    readToken,
    'private-value',
    'private detail',
  ])
    assert.equal(output.includes(hidden), false, 'output leaks a value');
  return { code, output };
}

function lookup(answers = {}, env = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const key = options.headers.apikey;
    const caller =
      key === secret
        ? 'service'
        : key === publishable
          ? 'signed-out'
          : 'keyless';
    const answer = {
      service: reply(200, 'null'),
      'signed-out': reply(401, refused),
      keyless: reply(401, '{"message":"private detail"}'),
      ...answers,
    }[caller];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return capture(
    ['lookup'],
    {
      PRODUCTION_SUPABASE_SECRET_KEY: secret,
      PRODUCTION_SUPABASE_PUBLISHABLE_KEY: publishable,
      ...env,
    },
    fetchImpl
  ).then((result) => ({ ...result, calls }));
}

function worker(versions, { name = 'finance', env = {}, after, status } = {}) {
  const calls = [];
  let deploymentReads = 0;
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (status) return reply(status, '{"success":false}');
    let result;
    if (url.endsWith('/deployments')) {
      deploymentReads += 1;
      const ids = Object.keys(versions);
      result = {
        deployments: [
          {
            id: deploymentReads > 1 && after ? after : 'deployment-1',
            versions: ids.map((version_id) => ({
              version_id,
              percentage: 100 / ids.length,
            })),
          },
        ],
      };
    } else {
      const id = url.split('/').at(-1);
      result = { id, resources: { bindings: versions[id] } };
    }
    return reply(200, JSON.stringify({ success: true, result }));
  };
  return capture(
    ['flag', name],
    { WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN: readToken, ...env },
    fetchImpl
  ).then((result) => ({ ...result, calls }));
}

test('the lookup passes only when all three callers get the exact answer', async () => {
  const { code, output, calls } = await lookup();
  assert.equal(code, 0);
  assert.equal(output.match(/^PASS /gmu).length, 3);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map(({ url }) => url)).size, 1);
  for (const { url, options } of calls) {
    assert.match(
      url,
      /^https:\/\/nzamlzqfdwaaxdefwraj\.supabase\.co\/rest\/v1\/rpc\/lookup_finance_instrument_transaction_link\?p_ws_id=[0-9a-f-]{36}&p_transaction_id=[0-9a-f-]{36}$/u
    );
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['Accept-Profile'], 'private');
    assert.ok(options.signal instanceof AbortSignal);
  }
});

test('any other lookup answer fails', async () => {
  const cases = {
    service: [
      reply(200, ''),
      reply(200, '{}'),
      reply(200, '[]'),
      reply(200, '{"lot_id":"private detail"}'),
      reply(200, 'x'.repeat(5000)),
      reply(204, ''),
      reply(401, refused),
      reply(404, '{"code":"PGRST202"}'),
      reply(406, '{"code":"PGRST106"}'),
      reply(500, 'private detail'),
      new Error('private detail'),
    ],
    'signed-out': [
      reply(200, 'null'),
      reply(401, ''),
      reply(401, '{"code":"PGRST301"}'),
      reply(403, refused),
      reply(404, '{"code":"PGRST202"}'),
      reply(406, '{"code":"PGRST106"}'),
      new Error('private detail'),
    ],
    keyless: [
      reply(200, 'null'),
      reply(404, '{"code":"PGRST202"}'),
      reply(500, ''),
      new Error('private detail'),
    ],
  };
  for (const [caller, answers] of Object.entries(cases))
    for (const answer of answers) {
      const { code, output } = await lookup({ [caller]: answer });
      assert.equal(code, 1, `${caller} ${answer.status ?? 'no answer'}`);
      assert.match(output, new RegExp(`^FAIL lookup as ${caller}: `, 'mu'));
      assert.equal(output.match(/^PASS /gmu).length, 2);
    }
  assert.equal(judgeLookup('someone', { status: 200, body: 'null' }).ok, false);
});

test('a missing or wrong key refuses before any request', async () => {
  for (const env of [
    { PRODUCTION_SUPABASE_SECRET_KEY: undefined },
    { PRODUCTION_SUPABASE_SECRET_KEY: publishable },
    { PRODUCTION_SUPABASE_PUBLISHABLE_KEY: undefined },
    { PRODUCTION_SUPABASE_PUBLISHABLE_KEY: secret },
    { RUNNER_DEBUG: '1' },
    { ACTIONS_STEP_DEBUG: 'true' },
  ]) {
    const { code, calls } = await lookup({}, env);
    assert.equal(code, 1);
    assert.equal(calls.length, 0);
  }
});

test('a binding list proves the flag off only when it is absent or not true', () => {
  for (const [bindings, state, ok] of [
    [[other], 'absent', true],
    [flag({ type: 'plain_text', text: 'false' }), 'not-true', true],
    [flag({ type: 'plain_text', text: '' }), 'not-true', true],
    [flag({ type: 'plain_text', text: 'true' }), 'TRUE', false],
    [flag({ type: 'secret_text' }), 'secret-value-unknown', false],
    [flag({ type: 'plain_text' }), 'unknown', false],
    [flag({ type: 'json', json: 'true' }), 'unknown', false],
    [flag({ type: 'secrets_store_secret' }), 'unknown', false],
    [
      [
        { name: FLAG, type: 'plain_text', text: 'false' },
        { name: FLAG, type: 'plain_text', text: 'true' },
      ],
      'unknown',
      false,
    ],
    [[], 'unknown', false],
    [[{}], 'unknown', false],
    [undefined, 'unknown', false],
  ]) {
    assert.equal(flagState(bindings), state);
    assert.equal(judgeFlag([state]), ok, state);
  }
  assert.equal(judgeFlag([]), false);
  assert.equal(judgeFlag(['absent', 'TRUE']), false);
});

test('the flag readback covers every serving version with reads only', async () => {
  const pass = await worker({ [V1]: [other], [V2]: [other] });
  assert.equal(pass.code, 0);
  assert.equal(pass.output, `PASS ${FLAG} on tuturuuu-finance: absent, absent`);
  const paths = pass.calls.map(({ url }) => url.split('/workers/scripts/')[1]);
  assert.deepEqual(paths, [
    'tuturuuu-finance/deployments',
    `tuturuuu-finance/versions/${V1}`,
    `tuturuuu-finance/versions/${V2}`,
    'tuturuuu-finance/deployments',
  ]);
  for (const { options } of pass.calls) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
  }

  const split = await worker({
    [V1]: [other],
    [V2]: flag({ type: 'plain_text', text: 'true' }),
  });
  assert.equal(split.code, 1);
  assert.match(split.output, /^FAIL .*: absent, TRUE$/u);
});

test('an unreadable Worker is unknown and never uses a deploy token', async () => {
  for (const status of [401, 403, 404, 500]) {
    const { code, output, calls } = await worker({}, { name: 'web', status });
    assert.equal(code, 1);
    assert.equal(
      output,
      `FAIL ${FLAG} on ${WORKERS.web}: unknown (last status=${status})`
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${readToken}`);
  }
  const changed = await worker({ [V1]: [other] }, { after: 'deployment-2' });
  assert.equal(changed.code, 1);
  assert.match(changed.output, /unknown \(deployment changed\)$/u);

  const timeout = await capture(
    ['flag', 'finance'],
    { WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN: readToken },
    async () => {
      throw new Error('private detail');
    }
  );
  assert.equal(timeout.code, 1);

  for (const env of [
    { WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN: '' },
    { CLOUDFLARE_API_TOKEN: 'x' },
    { WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: 'x' },
    { RUNNER_DEBUG: '1' },
  ]) {
    const { code, calls } = await worker({ [V1]: [other] }, { env });
    assert.equal(code, 1);
    assert.equal(calls.length, 0);
  }
  for (const args of [[], ['flag'], ['flag', 'drive'], ['lookup', 'x'], ['x']])
    assert.equal((await capture(args, {}, async () => assert.fail())).code, 1);
});

test('the workflow is a fixed main-only read with the narrowest credentials', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch?.inputs, undefined);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(workflow.jobs), ['admit', 'lookup', 'flag']);
  const { admit, ...readers } = workflow.jobs;
  assert.equal(admit.if, undefined);
  assert.match(admit.steps[0].run, /"\$GITHUB_REF" = refs\/heads\/main/u);
  assert.match(admit.steps[0].run, /"\$GITHUB_REF_PROTECTED" = true/u);
  for (const job of Object.values(readers)) {
    assert.equal(job.needs, 'admit');
    assert.equal(
      job.if,
      "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref_protected && github.ref == 'refs/heads/main'"
    );
    assert.deepEqual(job.steps[0].with, {
      ref: '${{ github.sha }}',
      'persist-credentials': false,
    });
  }
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job['runs-on'], 'ubuntu-24.04');
    assert.ok(job['timeout-minutes'] <= 5);
    assert.equal(job.permissions, undefined);
    assert.equal(job['continue-on-error'], undefined);
    for (const step of job.steps) {
      assert.equal(step['continue-on-error'], undefined);
      if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/u);
      assert.doesNotMatch(step.run ?? '', /set -[a-z]*x|curl|\$\{\{/u);
    }
  }
  assert.deepEqual(readers.lookup.steps.at(-1).env, {
    PRODUCTION_SUPABASE_PUBLISHABLE_KEY:
      '${{ vars.PRODUCTION_SUPABASE_PUBLISHABLE_KEY }}',
    PRODUCTION_SUPABASE_SECRET_KEY:
      '${{ secrets.PRODUCTION_SUPABASE_SECRET_KEY }}',
  });
  assert.equal(readers.lookup.environment, undefined);
  assert.equal(readers.flag.environment, 'wave1-finance-production');
  assert.deepEqual(readers.flag.strategy, {
    'fail-fast': false,
    matrix: { worker: ['finance', 'web'] },
  });
  assert.deepEqual(readers.flag.steps.at(-1).env, {
    WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN:
      '${{ secrets.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN }}',
    WORKER: '${{ matrix.worker }}',
  });
  assert.equal(
    JSON.stringify(workflow).match(/secrets\./gu).length,
    2,
    'only the two read steps receive a secret'
  );
});
