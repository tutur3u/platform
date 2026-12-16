// Contract and behavior of the dedicated Supabase service key path
// (supabase-service-key.yaml, scripts/ci/supabase-service-key.mjs). The
// generic secret-workflow contract it shares with the other dispatch-only
// secret workflows is pinned in shared-secret-write.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as serviceKey from './supabase-service-key.mjs';
import { SUPABASE_KEY_NAME } from './shared-secret-api.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper.js');
const here = dirname(fileURLToPath(import.meta.url));
const NAME = 'supabase-service-key.yaml';
const SCRIPT = 'node scripts/ci/supabase-service-key.mjs';
const text = readFileSync(join(here, '../../.github/workflows', NAME), 'utf8');
const workflow = readWorkflow(NAME, { raw: true });
const job = workflow.jobs.manage;
const step = job.steps.at(-1);
const script = step.run;
const lines = script.trim().split('\n');

const VALUE = 'Zk9Qd2xjTnJ0eUh2bUJxMVd6U2Y4a0xwRDNhRzVqVXhNYzJPdkVuQTdyS2g=';
const OTHER = 'Qm5HdFhwTHZ3c1o5aUt1UjJlRmNZOGRBeDNOeTdUaFZvMWJKcUU=';
const ID = (n) => `123e4567-e89b-12d3-a456-42661417400${n}`;
const sha = (value) => createHash('sha256').update(value).digest('hex');
const ENV = serviceKey.managementEnv({
  CLOUDFLARE_API_TOKEN: 'cf',
  SUPABASE_KEY_MANAGEMENT_TOKEN: 'sb',
  KEY_NAME: 'cf_research',
});
const plan = serviceKey.resolveServiceKeyPlan('cf_research');

function provider(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const route = routes.find(
      ({ match, method = 'GET' }) =>
        String(url).includes(match) && (init.method ?? 'GET') === method
    );
    const reply = route?.reply ?? { status: 404, body: {} };
    const { status = 200, body } =
      typeof reply === 'function' ? reply(init) : reply;
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
}
const capture = () => {
  const out = [];
  return { out, log: (line) => out.push(line) };
};
const key = (n, name, extra = {}) => ({
  name,
  id: ID(n),
  type: 'secret',
  ...extra,
});

// Workflow contract ----------------------------------------------------------

test('SK-1: the job runs in a protected environment; no pull request trigger', () => {
  assert.equal(job.environment, 'supabase-family-key');
  assert.equal(job.permissions, undefined);
  assert.equal(job.env, undefined, 'credentials stay on the secret step');
  assert.equal(
    step.env.SUPABASE_KEY_MANAGEMENT_TOKEN,
    '$' + '{{ secrets.SUPABASE_KEY_MANAGEMENT_TOKEN }}'
  );
  assert.ok(!/pull_request/.test(text));
});

test('SK-1: the Management token is read only from the new environment secret name', () => {
  const names = [...text.matchAll(/secrets\.([A-Z0-9_]+)/g)].map(([, n]) => n);
  assert.deepEqual(names.sort(), [
    'SUPABASE_FAMILY_KEY_CLOUDFLARE_API_TOKEN',
    'SUPABASE_KEY_MANAGEMENT_TOKEN',
  ]);
  assert.ok(!text.includes('SUPABASE_ACCESS_TOKEN'));
  assert.ok(!script.includes('SUPABASE_ACCESS_TOKEN'));
  assert.equal(
    Object.keys(step.env)
      .filter((name) => /SUPABASE/.test(name))
      .sort()
      .join(),
    'SUPABASE_KEY_MANAGEMENT_TOKEN,SUPABASE_PROJECT_REF'
  );
});

test('an inherited SUPABASE_ACCESS_TOKEN never reaches the helpers', () => {
  const bridged = serviceKey.managementEnv({
    SUPABASE_ACCESS_TOKEN: 'repo-level',
    SUPABASE_KEY_MANAGEMENT_TOKEN: 'environment',
  });
  assert.equal(bridged.SUPABASE_ACCESS_TOKEN, 'environment');
  assert.equal(bridged.SUPABASE_KEY_MANAGEMENT_TOKEN, undefined);
  const missing = serviceKey.managementEnv({
    SUPABASE_ACCESS_TOKEN: 'repo-level',
  });
  assert.equal(missing.SUPABASE_ACCESS_TOKEN, undefined);
});

test('SK-2: workflow_dispatch only; every input is a choice; main only', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  const inputs = workflow.on.workflow_dispatch.inputs;
  for (const [name, input] of Object.entries(inputs))
    assert.equal(input.type, 'choice', `${name} must be a choice`);
  assert.deepEqual(Object.keys(inputs), ['action', 'key']);
  assert.deepEqual(inputs.action.options, ['create', 'revoke']);
  assert.equal(
    job.if,
    "github.repository == 'tutur3u/platform' && github.ref == 'refs/heads/main'"
  );
  assert.deepEqual(job['runs-on'], ['self-hosted', 'tuturuuu-protected']);
  assert.ok(
    !/\b(?:schedule|workflow_run|push|pull_request_target):/.test(text)
  );
});

test('SK-2: the key choices equal the reviewed target table', () => {
  const table = serviceKey.readTargetTable();
  assert.deepEqual(
    workflow.on.workflow_dispatch.inputs.key.options,
    Object.keys(table.targets)
  );
  assert.equal(step.env.KEY_NAME, '$' + '{{ inputs.key }}');
  assert.deepEqual(table.targets.cf_research, {
    worker: 'tuturuuu-research',
    binding: 'SUPABASE_SECRET_KEY',
  });
  for (const option of workflow.on.workflow_dispatch.inputs.key.options) {
    assert.match(option, SUPABASE_KEY_NAME);
    assert.ok(
      !option.includes('-'),
      `hyphenated key choice forbidden: ${option}`
    );
  }
  assert.deepEqual(
    [...new Set(Object.values(table.targets).map((t) => t.worker))],
    ['tuturuuu-research']
  );
});

test('SK-3: tracing off and masks precede every provider call', () => {
  assert.ok(script.startsWith('set -euo pipefail\nset +x\n'));
  assert.ok(!/set -[a-z]*x|xtrace|bash -x|\bsh -x/.test(text));
  const firstCall = script.indexOf(SCRIPT);
  for (const name of [
    'SUPABASE_KEY_MANAGEMENT_TOKEN',
    'CLOUDFLARE_API_TOKEN',
  ]) {
    const mask = script.indexOf(`printf '::add-mask::%s\\n' "$${name}"`);
    assert.ok(mask > -1 && mask < firstCall);
  }
  const valueMask = script.indexOf(`printf '::add-mask::%s\\n' "$value"`);
  const assign = script.indexOf('value="$(');
  assert.ok(assign > -1 && assign < valueMask);
  for (const consumer of [`${SCRIPT} distinct`, `${SCRIPT} put`])
    assert.ok(script.indexOf(consumer) > valueMask);
});

test('SK-3: the value is never an argument, output, file, artifact or cache', () => {
  assert.ok(
    !/\becho\b|\btee\b|>(?!&2)|GITHUB_(?:ENV|OUTPUT|STEP_SUMMARY)/.test(script)
  );
  assert.ok(!/actions\/(?:cache|upload-artifact)@|outputs:/.test(text));
  const uses = lines.filter((line) => /\bvalue\b/.test(line));
  assert.deepEqual(uses, [
    `value="$(${SCRIPT} create)"`,
    `printf '::add-mask::%s\\n' "$value"`,
    `printf '%s' "$value" | ${SCRIPT} distinct`,
    `printf '%s' "$value" | ${SCRIPT} put`,
    'unset value',
  ]);
  assert.ok(!script.includes('$value" |') || !/\$value[^"]/.test(script));
  assert.ok(!/--value|--text|--secret|--token/.test(script));
});

test('SK-4/the distinct check: precedes the write, create precedes both', () => {
  const at = (needle) => script.indexOf(needle);
  assert.ok(at(`${SCRIPT} preflight`) < at(`${SCRIPT} create`));
  assert.ok(at(`${SCRIPT} create`) < at(`${SCRIPT} distinct`));
  assert.ok(at(`${SCRIPT} distinct`) < at(`${SCRIPT} put`));
  assert.ok(at(`${SCRIPT} put`) < at(`${SCRIPT} verify`));
  assert.match(lines.at(-1), /\bverify\b/);
  assert.ok(!script.includes('bulk'), 'one secret write, no bulk write');
});

test('revoke: same protections, no Cloudflare credential, exits after revoke', () => {
  assert.match(
    script,
    /revoke\)\s+unset CLOUDFLARE_API_TOKEN\s+node scripts\/ci\/supabase-service-key\.mjs revoke\s+exit\s+;;/
  );
  assert.match(script, /\*\).*exit 1/);
  assert.equal(step.env.KEY_ACTION, '$' + '{{ inputs.action }}');
});

// Script behavior -----------------------------------------------------------

test('only listed key names resolve; the table rejects strays and hyphenated names', () => {
  for (const bad of [
    'cf_web_families',
    'cf-research',
    'cf-research-2',
    'cf_research_9',
    '',
    undefined,
    'toString',
    'cf_research*',
  ]) {
    assert.throws(
      () => serviceKey.resolveServiceKeyPlan(bad),
      /listed key names/
    );
  }
  assert.deepEqual(plan.workers, [
    {
      name: 'tuturuuu-research',
      binding: 'SUPABASE_SECRET_KEY',
      type: 'secret_text',
    },
  ]);
  const stray = (targets, family = 'cf_research') =>
    JSON.stringify({ family, targets });
  const row = { worker: 'tuturuuu-research', binding: 'SUPABASE_SECRET_KEY' };
  assert.throws(
    () =>
      serviceKey.readTargetTable(stray({ 'cf-research': row }, 'cf-research')),
    /underscores only/
  );
  assert.throws(
    () => serviceKey.readTargetTable(stray({ 'cf_research-2': row })),
    /underscores only/
  );
  assert.throws(
    () => serviceKey.readTargetTable(stray({ cf_web_families: row })),
    /outside the cf_research key family/
  );
  assert.throws(
    () =>
      serviceKey.readTargetTable(
        stray({ cf_research: { ...row, worker: 'other' } })
      ),
    /invalid Worker/
  );
  assert.throws(
    () =>
      serviceKey.readTargetTable(stray({ cf_research: { ...row, extra: 1 } })),
    /unexpected field/
  );
});

test('a second create of an existing key is refused before any write', async () => {
  const { calls, fetchImpl } = provider([
    { match: 'api-keys', reply: { body: [key(1, 'cf_research')] } },
  ]);
  await assert.rejects(
    serviceKey.create(plan, { env: ENV, fetchImpl }),
    /no second key/
  );
  assert.ok(calls.every(({ init }) => (init.method ?? 'GET') === 'GET'));
});

test('preflight refuses a missing recipient Worker and an existing key', async () => {
  const none = provider([{ match: 'api-keys', reply: { body: [] } }]);
  await assert.rejects(
    serviceKey.preflight(plan, {
      env: ENV,
      fetchImpl: none.fetchImpl,
      log: () => {},
    }),
    /does not exist/
  );
  const present = provider([
    { match: '/settings', reply: { body: { result: {} } } },
    { match: 'api-keys', reply: { body: [key(1, 'cf_research')] } },
  ]);
  await assert.rejects(
    serviceKey.preflight(plan, {
      env: ENV,
      fetchImpl: present.fetchImpl,
      log: () => {},
    }),
    /already exists/
  );
});

const listing = (others = []) => [key(1, 'cf_research'), ...others];

test('equality with another key stops the run, by recorded hash or id', async () => {
  const cases = [
    [key(2, 'cf_web_families', { hash: sha(VALUE) })],
    [key(2, 'cf_web_families', { hash: sha(VALUE).toUpperCase() })],
    [{ ...key(2, 'service_role', { type: 'legacy' }), hash: sha(VALUE) }],
    [{ ...key(1, 'cf_web_families') }],
  ];
  for (const others of cases) {
    const { fetchImpl } = provider([
      { match: 'api-keys', reply: { body: listing(others) } },
    ]);
    const { out, log } = capture();
    await assert.rejects(
      serviceKey.distinct(plan, VALUE, { env: ENV, fetchImpl, log }),
      /dedicated MISMATCH/
    );
    assert.ok(out.some((line) => /: MISMATCH$/.test(line)));
    assert.ok(!out.includes('dedicated match'));
  }
});

test('distinct prints names and verdicts only, never a hash, id or value', async () => {
  const others = [
    key(2, 'cf_web_families'),
    key(3, 'recorded', { hash: sha(OTHER) }),
    key(4, 'masked', { api_key: 'sb_secret_abcd****' }),
    { ...key(5, 'anon', { type: 'publishable', hash: sha(VALUE) }) },
  ];
  const { calls, fetchImpl } = provider([
    { match: 'api-keys', reply: { body: listing(others) } },
  ]);
  const { out, log } = capture();
  await serviceKey.distinct(plan, VALUE, { env: ENV, fetchImpl, log });
  assert.deepEqual(out, [
    'compare cf_web_families: id-only',
    'compare recorded: match',
    'compare masked: id-only',
    'dedicated match',
  ]);
  const printed = out.join('\n');
  for (const forbidden of [
    VALUE,
    OTHER,
    sha(VALUE),
    sha(OTHER),
    ID(2),
    'sb_secret',
  ])
    assert.ok(!printed.includes(forbidden));
  assert.ok(!/[0-9a-f]{32,}|[A-Za-z0-9+/=]{40,}/.test(printed));
  assert.ok(calls.every(({ init }) => (init.method ?? 'GET') === 'GET'));
});

test('distinct never asks the provider to reveal values and ignores any api_key', async () => {
  const { calls, fetchImpl } = provider([
    {
      match: 'api-keys',
      reply: {
        body: listing([key(2, 'cf_web_families', { api_key: VALUE })]),
      },
    },
  ]);
  const { out, log } = capture();
  await serviceKey.distinct(plan, VALUE, { env: ENV, fetchImpl, log });
  assert.equal(out[0], 'compare cf_web_families: id-only');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/api-keys?reveal=false'));
  assert.ok(!calls.some(({ url }) => /reveal=true/.test(url)));
});

test('create reveals the value once; only the Worker write carries it, by body', async () => {
  const { calls, fetchImpl } = provider([
    { match: 'api-keys', method: 'POST', reply: { body: { api_key: VALUE } } },
    { match: 'api-keys', reply: { body: [] } },
    { match: '/secrets', method: 'PUT', reply: { body: { success: true } } },
  ]);
  const value = await serviceKey.create(plan, { env: ENV, fetchImpl });
  assert.equal(value, VALUE);
  const { out, log } = capture();
  await serviceKey.put(plan, value, { env: ENV, fetchImpl, log });
  assert.deepEqual(out, [
    'wrote tuturuuu-research: SUPABASE_SECRET_KEY (secret_text)',
  ]);
  const carriers = calls.filter(
    ({ url, init }) =>
      url.includes(VALUE) ||
      JSON.stringify(init.headers).includes(VALUE) ||
      (init.body ?? '').includes(VALUE)
  );
  assert.deepEqual(
    carriers.map(({ init }) => init.method),
    ['PUT']
  );
  assert.ok(
    carriers[0].url.endsWith('/workers/scripts/tuturuuu-research/secrets')
  );
  assert.deepEqual(JSON.parse(carriers[0].init.body), {
    name: 'SUPABASE_SECRET_KEY',
    text: VALUE,
    type: 'secret_text',
  });
});

test('readback fails closed on zero or duplicate keys of the exact name', async () => {
  const ok = [{ name: 'SUPABASE_SECRET_KEY', type: 'secret_text' }];
  const run = async (keys) => {
    const { fetchImpl } = provider([
      { match: 'api-keys', reply: { body: keys } },
      { match: '/secrets', reply: { body: { result: ok } } },
    ]);
    return serviceKey.verify(plan, {
      env: ENV,
      fetchImpl,
      log: () => {},
      retry: { attempts: 1, delayMs: 0 },
    });
  };
  await assert.rejects(run([]), /exactly one entry/);
  await assert.rejects(
    run([key(1, 'cf_research'), key(2, 'cf_research')]),
    /exactly one entry/
  );
  await assert.rejects(
    run([key(1, 'cf_research'), key(2, 'cf_research_2')]),
    /at most 1 allowed/
  );
  await run([key(1, 'cf_research'), key(2, 'cf_web_families')]);
});

test('readback prints key name, id and type, the family count, and the Worker secret', async () => {
  const { fetchImpl } = provider([
    { match: 'api-keys', reply: { body: [key(1, 'cf_research')] } },
    {
      match: '/secrets',
      reply: {
        body: {
          result: [{ name: 'SUPABASE_SECRET_KEY', type: 'secret_text' }],
        },
      },
    },
  ]);
  const { out, log } = capture();
  await serviceKey.verify(plan, {
    env: ENV,
    fetchImpl,
    log,
    retry: { attempts: 1, delayMs: 0 },
  });
  assert.deepEqual(out, [
    `supabase key cf_research id ${ID(1)} (secret)`,
    'tuturuuu-research: SUPABASE_SECRET_KEY (secret_text)',
    'cf_research* keys: 1 (cf_research)',
  ]);
});

test('rotation window: the next name may coexist with the old key, no more', async () => {
  const next = serviceKey.resolveServiceKeyPlan('cf_research_2');
  const ok = [{ name: 'SUPABASE_SECRET_KEY', type: 'secret_text' }];
  const { fetchImpl } = provider([
    {
      match: 'api-keys',
      reply: { body: [key(1, 'cf_research'), key(2, 'cf_research_2')] },
    },
    { match: '/secrets', reply: { body: { result: ok } } },
  ]);
  const { out, log } = capture();
  await serviceKey.verify(next, {
    env: ENV,
    fetchImpl,
    log,
    retry: { attempts: 1, delayMs: 0 },
  });
  assert.equal(out.at(-1), 'cf_research* keys: 2 (cf_research, cf_research_2)');
});

test('revoke deletes by exact name only and reads absence back', async () => {
  let listed = [
    key(2, 'cf_research_2'),
    key(3, 'cf_web_families'),
    key(1, 'cf_research'),
  ];
  const { fetchImpl, calls } = provider([
    { match: 'api-keys', reply: () => ({ body: listed }) },
    {
      match: ID(1),
      method: 'DELETE',
      reply: () => {
        listed = listed.filter((entry) => entry.id !== ID(1));
        return { body: { api_key: VALUE } };
      },
    },
  ]);
  const { out, log } = capture();
  await serviceKey.revoke(plan, {
    env: ENV,
    fetchImpl,
    log,
    retry: { attempts: 1 },
  });
  assert.deepEqual(
    calls.map(({ init }) => init.method),
    ['GET', 'DELETE', 'GET']
  );
  assert.ok(calls[1].url.includes(`/api-keys/${ID(1)}?`));
  assert.equal(calls[1].init.body, undefined);
  assert.deepEqual(out, [
    'key cf_research revoked; cf_research* keys: 1 (cf_research_2)',
  ]);
  assert.ok(!out.join('').includes(VALUE));
});

test('revoke of a missing key is already revoked; ambiguity and leftovers fail', async () => {
  const none = provider([
    { match: 'api-keys', reply: { body: [key(2, 'cf_research_2')] } },
  ]);
  const { out, log } = capture();
  await serviceKey.revoke(plan, { env: ENV, fetchImpl: none.fetchImpl, log });
  assert.deepEqual(out, [
    'key cf_research already absent',
    'cf_research* keys: 1 (cf_research_2)',
  ]);
  assert.deepEqual(
    none.calls.map(({ init }) => init.method),
    ['GET']
  );
  const twice = provider([
    {
      match: 'api-keys',
      reply: { body: [key(1, 'cf_research'), key(2, 'cf_research')] },
    },
  ]);
  await assert.rejects(
    serviceKey.revoke(plan, {
      env: ENV,
      fetchImpl: twice.fetchImpl,
      log: () => {},
    }),
    /exactly one entry/
  );
  assert.deepEqual(
    twice.calls.map(({ init }) => init.method),
    ['GET']
  );
});

test('the real CLI rejects empty or malformed stdin and an unlisted key without output', () => {
  for (const [args, input, env] of [
    [['put'], '', { KEY_NAME: 'cf_research' }],
    [['distinct'], 'short', { KEY_NAME: 'cf_research' }],
    [['put'], `${VALUE} extra`, { KEY_NAME: 'cf_research' }],
    [['put'], VALUE, { KEY_NAME: 'cf_web_families' }],
    [['put'], VALUE, { KEY_NAME: 'cf-research' }],
    [['put'], VALUE, {}],
  ]) {
    const run = spawnSync(
      process.execPath,
      ['scripts/ci/supabase-service-key.mjs', ...args],
      {
        cwd: join(here, '../..'),
        input,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, ...env },
      }
    );
    assert.notEqual(run.status, 0);
    assert.ok(!`${run.stdout}${run.stderr}`.includes(VALUE.slice(0, 10)));
  }
});

test('SK-3: an empty or malformed value is refused before any provider call', async () => {
  for (const command of ['distinct', 'put']) {
    for (const input of ['', '\n', 'short', `${VALUE} extra`]) {
      const { calls, fetchImpl } = provider([]);
      await assert.rejects(
        serviceKey.main([command], {
          env: ENV,
          fetchImpl,
          readStdin: () => input,
        }),
        /unexpected shape/
      );
      assert.deepEqual(calls, []);
    }
  }
});
