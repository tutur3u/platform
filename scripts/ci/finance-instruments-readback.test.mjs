import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

function worker(
  versions,
  {
    name = 'finance',
    env = {},
    after,
    status = 200,
    success = true,
    answerId,
  } = {}
) {
  const calls = [];
  let deploymentReads = 0;
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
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
      result = { id: answerId ?? id, resources: { bindings: versions[id] } };
    }
    return reply(status, JSON.stringify({ success, result }));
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
      // The right body with another status is still not the expected answer.
      reply(201, 'null'),
      reply(401, 'null'),
      reply(500, 'null'),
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
    // The answer is otherwise complete, so only its status can refuse it.
    const { code, output, calls } = await worker(
      { [V1]: [other] },
      { name: 'web', status }
    );
    assert.equal(code, 1);
    assert.equal(
      output,
      `FAIL ${FLAG} on ${WORKERS.web}: unknown (last status=${status})`
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${readToken}`);
  }
  for (const success of [false, null]) {
    const { code, output } = await worker({ [V1]: [other] }, { success });
    assert.equal(code, 1);
    assert.match(output, /unknown \(last status=200\)$/u);
  }
  const swapped = await worker({ [V1]: [other] }, { answerId: V2 });
  assert.equal(swapped.code, 1);
  assert.equal(swapped.output, `FAIL ${FLAG} on ${WORKERS.finance}: unknown`);
  const malformed = await worker({ 'not-a-version': [other] });
  assert.equal(malformed.code, 1);
  assert.equal(malformed.calls.length, 1);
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

const ATTEMPT_CHECK = 'test "$ADMITTED_ATTEMPT" = "$GITHUB_RUN_ATTEMPT"';
const ACTOR_CHECK = String.raw`test "$GITHUB_REPOSITORY" = tutur3u/platform
test "$GITHUB_EVENT_NAME" = workflow_dispatch
test "$GITHUB_REF_PROTECTED" = true
test "$GITHUB_REF" = refs/heads/main
for actor in "$GITHUB_ACTOR" "$TRIGGERING_ACTOR"; do
  [[ "$actor" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}$ ]]
  trusted=$(gh api "repos/$GITHUB_REPOSITORY/collaborators/$actor/permission" \
    --jq '.user.type == "User" and (.permission == "admin" or .role_name == "maintain")')
  test "$trusted" = true
done
`;

test('every job runs exactly the reviewed commands, in order', () => {
  const { 'verify-main-reachability': gate, lookup, flag } = workflow.jobs;
  const runs = (job) => job.steps.map(({ run, uses }) => run ?? uses);
  const [reachability, ...admission] = runs(gate);
  // The same gate as the other main-only workflow with a release environment.
  assert.equal(
    reachability,
    readWorkflow('coordinator-db-production-state.yaml').jobs[
      'verify-main-reachability'
    ].steps[0].run
  );
  assert.deepEqual(admission, [
    ACTOR_CHECK,
    'echo "attempt=$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"',
  ]);
  const setup = [
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
  ];
  assert.deepEqual(runs(lookup), [
    ATTEMPT_CHECK,
    ACTOR_CHECK,
    ...setup,
    'node scripts/ci/finance-instruments-readback.mjs lookup',
  ]);
  assert.deepEqual(runs(flag), [
    ATTEMPT_CHECK,
    ACTOR_CHECK,
    ...setup,
    'node scripts/ci/finance-instruments-readback.mjs flag "$WORKER"',
  ]);
});

test('each job refuses another ref, an untrusted actor or a partial re-run', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'instruments-readback-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Answers the permission question from the actor's name in the request path.
  writeFileSync(
    join(dir, 'gh'),
    '#!/bin/sh\ncase "$2" in */trusted/permission) echo true ;; */unavailable/permission) exit 1 ;; *) echo false ;; esac\n',
    { mode: 0o700 }
  );
  const status = (run, env) =>
    spawnSync('bash', ['-eo', 'pipefail', '-c', run], {
      env: { PATH: `${dir}:${process.env.PATH}`, ...env },
    }).status;
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_ACTOR: 'trusted',
    TRIGGERING_ACTOR: 'trusted',
  };
  assert.equal(status(ACTOR_CHECK, env), 0);
  for (const override of [
    { GITHUB_REPOSITORY: 'someone/platform' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_REF: 'refs/heads/topic' },
    { GITHUB_REF: 'refs/tags/release/finance/aaaaaaaaaaaa' },
    { GITHUB_ACTOR: 'untrusted' },
    { TRIGGERING_ACTOR: 'untrusted' },
    { TRIGGERING_ACTOR: 'unavailable' },
    { TRIGGERING_ACTOR: '' },
    { TRIGGERING_ACTOR: 'github-actions[bot]' },
  ])
    assert.equal(
      status(ACTOR_CHECK, { ...env, ...override }),
      1,
      JSON.stringify(override)
    );
  for (const [admitted, current, expected] of [
    ['1', '1', 0],
    ['2', '2', 0],
    ['1', '2', 1],
    ['', '1', 1],
  ])
    assert.equal(
      status(ATTEMPT_CHECK, {
        ADMITTED_ATTEMPT: admitted,
        GITHUB_RUN_ATTEMPT: current,
      }),
      expected
    );
});

test('the workflow is a fixed main-only read with the narrowest credentials', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch?.inputs, undefined);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(workflow.jobs), [
    'verify-main-reachability',
    'lookup',
    'flag',
  ]);
  const { 'verify-main-reachability': gate, ...readers } = workflow.jobs;
  assert.equal(gate.if, undefined);
  assert.equal(gate.environment, undefined);
  assert.deepEqual(gate.outputs, {
    attempt: '${{ steps.attempt.outputs.attempt }}',
  });
  assert.equal(gate.steps.at(-1).id, 'attempt');
  assert.deepEqual(
    { ...gate.env, ...gate.steps[1].env },
    {
      GH_TOKEN: '${{ github.token }}',
      TRIGGERING_ACTOR: '${{ github.triggering_actor }}',
    }
  );
  for (const job of Object.values(readers)) {
    assert.equal(job.needs, 'verify-main-reachability');
    assert.equal(
      job.if,
      "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref_protected && github.ref == 'refs/heads/main'"
    );
    assert.deepEqual(job.steps[0].env, {
      ADMITTED_ATTEMPT: '${{ needs.verify-main-reachability.outputs.attempt }}',
    });
    assert.deepEqual(job.steps[1].env, {
      GH_TOKEN: '${{ github.token }}',
      TRIGGERING_ACTOR: '${{ github.triggering_actor }}',
    });
    assert.deepEqual(job.steps[2].with, {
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
      assert.equal(step.if, undefined);
      if (step.run === ACTOR_CHECK || step.run === ATTEMPT_CHECK)
        assert.equal(step.shell, 'bash');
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
  assert.equal(readers.lookup.environment, 'supabase-production-migrations');
  assert.deepEqual(readers.flag.environment, {
    name: 'wave1-finance-production',
    deployment: false,
  });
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
