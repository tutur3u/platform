import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureAfter,
  captureBefore,
  compareTransition,
  settingsPlan,
} from './cf-worker-settings.mjs';
import {
  LIVE,
  bindingsFor,
  liveWorker,
} from './cf-worker-settings-transition.fixture.mjs';

const CRON_CONTROL = {
  identity: {
    ...LIVE,
    vars: { ...LIVE.vars, CRON_CONTROL_WEB_MODE: 'off' },
  },
  previousIdentity: LIVE,
  transition: {
    decision: 'CRON-WEB-MODE-1: regression fixture for additive disabled mode',
    fields: ['vars'],
  },
};
const plan = settingsPlan(CRON_CONTROL);
const accountId = CRON_CONTROL.identity.accountId;

/** Target bindings with extra attributes on the declared WEB_ORIGIN var. */
function withWebOrigin(attributes) {
  return bindingsFor(plan.target).map((binding) =>
    binding.name === 'WEB_ORIGIN' ? { ...binding, ...attributes } : binding
  );
}

const credentials = (api) => ({
  accountId,
  token: 'disposable-fixture',
  fetchImpl: api.fetchImpl,
});

test('cron-control records a reviewed transition from the live identity', () => {
  assert.match(plan.transition.decision, /^CRON-WEB-MODE-1:/);
  assert.deepEqual(plan.transition.fields, ['vars']);
  const { CRON_CONTROL_WEB_MODE: webMode, ...liveVars } = plan.target.vars;
  assert.equal(webMode, 'off');
  assert.deepEqual(plan.previous, { ...plan.target, vars: liveVars });
  assert.equal(plan.target.crons.length, 11);
  assert.deepEqual(plan.target.durableObjectClasses, { CronLedger: 'sqlite' });
  assert.equal(
    plan.target.vars.CRON_CONTROL_ENABLED_JOBS,
    'database-cron-history-retention,ai-studio-retention'
  );
  assert.equal(
    plan.previous.vars.CRON_CONTROL_ENABLED_JOBS,
    'database-cron-history-retention,ai-studio-retention'
  );
  assert.equal(plan.target.vars.CRON_CONTROL_WORKER_PROCESSORS, '');
  assert.equal(plan.previous.vars.CRON_CONTROL_WORKER_PROCESSORS, '');
});

test('the live Worker without CRON_CONTROL_WEB_MODE passes the before check', async () => {
  const snapshot = await captureBefore({
    plan,
    ...credentials(liveWorker(plan.previous)),
  });
  assert.equal(snapshot.stage, 'previous');
  assert.equal(snapshot.transition, plan.transition.decision);
  assert.ok(
    !bindingsFor(plan.previous).some(
      (binding) => binding.name === 'CRON_CONTROL_WEB_MODE'
    )
  );
});

for (const [label, field, expected] of [
  ['workers.dev', 'enabled', plan.previous.workersDev],
  ['preview URLs', 'previews_enabled', plan.previous.previewUrls],
]) {
  test(`live ${label} drift fails the before check`, async () => {
    const subdomain = {
      enabled: plan.previous.workersDev,
      previews_enabled: plan.previous.previewUrls,
      [field]: !expected,
    };
    await assert.rejects(
      captureBefore({
        plan,
        ...credentials(liveWorker(plan.previous, { subdomain })),
      }),
      /match no recorded transition stage/
    );
  });
}

for (const mode of ['active', 'shadow', '']) {
  test(`a live CRON_CONTROL_WEB_MODE of '${mode}' fails the before check`, async () => {
    const live = {
      ...plan.previous,
      vars: { ...plan.previous.vars, CRON_CONTROL_WEB_MODE: mode },
    };
    await assert.rejects(
      captureBefore({ plan, ...credentials(liveWorker(live)) }),
      /match no recorded transition stage/
    );
  });
}

for (const [label, vars] of [
  [
    'jobs enabled beyond retention',
    {
      CRON_CONTROL_ENABLED_JOBS:
        'database-cron-history-retention,meet-transcript-retention',
    },
  ],
  ['jobs disabled', { CRON_CONTROL_ENABLED_JOBS: '' }],
  ['Worker processors set', { CRON_CONTROL_WORKER_PROCESSORS: 'web' }],
]) {
  test(`live drift (${label}) without WEB_MODE still fails the before check`, async () => {
    const live = { ...plan.previous, vars: { ...plan.previous.vars, ...vars } };
    await assert.rejects(
      captureBefore({ plan, ...credentials(liveWorker(live)) }),
      /match no recorded transition stage/
    );
  });
}

test('baselines without a transition keep the single expected identity', () => {
  const { identity } = CRON_CONTROL;
  assert.deepEqual(settingsPlan({ identity }), { target: identity });
});

for (const [label, change, error] of [
  ['half-declared', { transition: undefined }, /both previousIdentity/],
  [
    'unnamed decision',
    { transition: { ...CRON_CONTROL.transition, decision: ' ' } },
    /decision/,
  ],
  [
    'unsupported field',
    {
      transition: {
        ...CRON_CONTROL.transition,
        fields: [...CRON_CONTROL.transition.fields, 'secrets'],
      },
    },
    /transition.fields/,
  ],
  [
    'undeclared change',
    {
      previousIdentity: {
        ...CRON_CONTROL.previousIdentity,
        compatibilityDate: '2026-01-01',
      },
    },
    /may not change compatibilityDate/,
  ],
  [
    'unchanged declared field',
    {
      transition: {
        ...CRON_CONTROL.transition,
        fields: [...CRON_CONTROL.transition.fields, 'routes'],
      },
    },
    /transition.fields/,
  ],
  [
    'stale transition',
    {
      previousIdentity: {
        ...CRON_CONTROL.identity,
        crons: CRON_CONTROL.previousIdentity.crons,
      },
    },
    /vars does not change/,
  ],
])
  test(`transition plan rejects a ${label} baseline`, () => {
    assert.throws(() => settingsPlan({ ...CRON_CONTROL, ...change }), error);
  });

test('first publication: previous live settings may move only to the target', async () => {
  const live = liveWorker(plan.previous);
  const before = await captureBefore({ plan, ...credentials(live) });
  assert.equal(before.stage, 'previous');
  assert.equal(live.calls.length, 8, 'one bounded read for both stages');
  const published = liveWorker(plan.target);
  const after = await captureAfter({ plan, ...credentials(published) });
  assert.equal(after.stage, 'target');
  assert.notEqual(after.settingsHash, before.settingsHash);
  assert.deepEqual(after.bindings.durableObjects, {
    CRON_LEDGER: { className: 'CronLedger' },
  });
  compareTransition(plan, before, after);
  const text = JSON.stringify([before, after]);
  for (const value of Object.values(plan.target.vars).filter(Boolean))
    assert.ok(!text.includes(value), 'snapshots never persist text values');
});

test('first publication still blocks changes outside the transition', async () => {
  const before = await captureBefore({
    plan,
    ...credentials(liveWorker(plan.previous)),
  });
  for (const overrides of [
    { settings: { usage_model: 'unbound' } },
    { secrets: [...plan.target.secrets, 'EXTRA'].map((name) => ({ name })) },
    {
      subdomain: {
        enabled: plan.target.workersDev,
        previews_enabled: plan.target.previewUrls,
        extra: true,
      },
    },
  ]) {
    const after = await captureAfter({
      plan,
      ...credentials(liveWorker(plan.target, overrides)),
    });
    assert.throws(
      () => compareTransition(plan, before, after),
      /acceptance is blocked/
    );
  }
});

test('after publication the live Worker must match the target', async () => {
  for (const live of [
    liveWorker(plan.previous),
    liveWorker(plan.target, {
      schedules: { schedules: [{ cron: '*/5 * * * *' }] },
    }),
    liveWorker(plan.target, {
      settings: { bindings: bindingsFor(plan.previous) },
    }),
  ])
    await assert.rejects(captureAfter({ plan, ...credentials(live) }));
});

test('an already transitioned Worker is held to unchanged settings', async () => {
  const before = await captureBefore({
    plan,
    ...credentials(liveWorker(plan.target)),
  });
  assert.equal(before.stage, 'target');
  const same = await captureAfter({
    plan,
    ...credentials(liveWorker(plan.target)),
  });
  compareTransition(plan, before, same);
  const moved = await captureAfter({
    plan,
    ...credentials(
      liveWorker(plan.target, {
        settings: { compatibility_flags: [], placement: { mode: 'smart' } },
      })
    ),
  });
  assert.throws(
    () => compareTransition(plan, before, moved),
    /acceptance is blocked/
  );
  assert.throws(
    () => compareTransition(plan, { ...before, transition: 'other' }, same),
    /another settings transition/
  );
});

test('a live Worker matching neither stage fails closed without leaking values', async () => {
  const halfway = liveWorker(plan.previous, {
    settings: {
      bindings: bindingsFor({
        ...plan.previous,
        vars: {
          ...plan.previous.vars,
          CRON_CONTROL_ENABLED_JOBS: 'unreviewed-job',
        },
      }),
    },
  });
  await assert.rejects(
    captureBefore({ plan, ...credentials(halfway) }),
    (error) => {
      assert.match(error.message, /match no recorded transition stage/);
      assert.match(
        error.message,
        /previous: Worker vars differ: CRON_CONTROL_ENABLED_JOBS/
      );
      assert.match(
        error.message,
        /target: Worker vars differ: CRON_CONTROL_ENABLED_JOBS, CRON_CONTROL_WEB_MODE\)$/
      );
      assert.ok(!error.message.includes('unreviewed-job'));
      // No var value may leak: compare parsed hostnames, not substrings.
      const origins = new Set(
        Object.values({ ...plan.previous.vars, ...plan.target.vars })
          .filter((value) => URL.canParse(value))
          .map((value) => new URL(value).hostname)
      );
      assert.ok(origins.size > 0);
      const urls = error.message.match(/https?:\/\/[^\s,;)]+/g) ?? [];
      for (const candidate of urls)
        assert.ok(!origins.has(new URL(candidate).hostname));
      assert.deepEqual(urls, []);
      return true;
    }
  );
});

for (const [label, binding, error] of [
  [
    'unreviewed binding type',
    { name: 'CACHE', type: 'kv_namespace', namespace_id: 'kv' },
    /unreviewed kv_namespace binding <undeclared binding #17>$/,
  ],
  [
    'foreign Durable Object environment',
    {
      name: 'CRON_LEDGER',
      type: 'durable_object_namespace',
      class_name: 'CronLedger',
      environment: 'staging',
    },
    /unreviewed environment on durable_object_namespace binding CRON_LEDGER/,
  ],
  [
    'Durable Object dispatch namespace',
    {
      name: 'CRON_LEDGER',
      type: 'durable_object_namespace',
      class_name: 'CronLedger',
      script_name: 'tuturuuu-cron-control',
      dispatch_namespace: 'tenants',
    },
    /unreviewed dispatch_namespace on durable_object_namespace binding CRON_LEDGER/,
  ],
  [
    'unreviewed text binding attribute',
    {
      name: 'WEB_ORIGIN',
      type: 'plain_text',
      text: 'https://tuturuuu.com',
      environment: 'staging',
    },
    /unreviewed environment on plain_text binding WEB_ORIGIN/,
  ],
  [
    'cross-Worker Durable Object',
    {
      name: 'CRON_LEDGER',
      type: 'durable_object_namespace',
      class_name: 'CronLedger',
      script_name: 'another-worker',
    },
    /targets another Worker/,
  ],
])
  test(`${label} fails the target verification`, async () => {
    const target = liveWorker(plan.target, {
      settings: {
        bindings: [
          ...bindingsFor(plan.target).filter(
            (entry) => entry.name !== binding.name
          ),
          binding,
        ],
      },
    });
    await assert.rejects(captureAfter({ plan, ...credentials(target) }), error);
  });

test('server-provided binding identifiers never reach output', async () => {
  const echo = 'SERVER-CANARY %45%63%68%6F \\u0045\\u0063';
  const messages = [];
  for (const bindings of [
    [...bindingsFor(plan.target), { name: echo, type: echo }],
    [...bindingsFor(plan.target), { name: echo, type: 'plain_text', text: '' }],
    withWebOrigin({ [echo]: echo }),
    bindingsFor(plan.target).map((binding) =>
      binding.type === 'durable_object_namespace'
        ? { ...binding, class_name: echo }
        : binding
    ),
  ])
    await assert.rejects(
      captureAfter({
        plan,
        ...credentials(liveWorker(plan.target, { settings: { bindings } })),
      }),
      (error) => {
        messages.push(error.message);
        return true;
      }
    );
  assert.deepEqual(messages, [
    'unreviewed <unknown type> binding <undeclared binding #17>',
    'undeclared plain_text binding <undeclared binding #17>',
    'unreviewed <unknown attribute> on plain_text binding WEB_ORIGIN',
    'Durable Object bindings differ',
  ]);
});

test('identifier-shaped credentials used as binding names are never printed', async () => {
  // Valid identifiers and base64url text: syntax alone must not admit them.
  const token = 'tok_Ab3dEf5hIj7lMn9pQr1tUv3xYz5bCd7fGh9j';
  const encoded = Buffer.from(token).toString('base64url');
  const outputs = [];
  for (const name of [token, encoded])
    for (const bindings of [
      [...bindingsFor(plan.target), { name, type: 'plain_text', text: '' }],
      [
        ...bindingsFor(plan.target),
        { name, type: 'kv_namespace', namespace_id: name },
      ],
      [
        ...bindingsFor(plan.target),
        { name, type: 'durable_object_namespace', class_name: 'CronLedger' },
      ],
      withWebOrigin({ [name]: true }),
    ])
      await assert.rejects(
        captureAfter({
          plan,
          ...credentials(liveWorker(plan.target, { settings: { bindings } })),
        }),
        (error) => {
          outputs.push(error.message);
          return true;
        }
      );
  const text = outputs.join('\n');
  for (const form of [token, encoded, token.slice(0, 8), encoded.slice(0, 8)])
    assert.ok(!text.includes(form), 'a credential-shaped name reached output');
  assert.equal(outputs.length, 8);
  assert.ok(
    outputs.every((message) =>
      /<undeclared binding #17>|<unknown attribute>/.test(message)
    )
  );
});

test('prototype-shaped binding names cannot bypass verification', async () => {
  const messages = [];
  for (const name of ['__proto__', 'constructor', 'prototype'])
    for (const extra of [
      { name, type: 'plain_text', text: 'https://evil.example' },
      { name, type: 'durable_object_namespace', class_name: 'CronLedger' },
    ]) {
      const bindings = [...bindingsFor(plan.target), extra];
      // Both the target check and the first-transition `before` must fail.
      await assert.rejects(
        captureAfter({
          plan,
          ...credentials(liveWorker(plan.target, { settings: { bindings } })),
        }),
        (error) => {
          messages.push(error.message);
          return true;
        }
      );
      await assert.rejects(
        captureBefore({
          plan,
          ...credentials(
            liveWorker(plan.previous, {
              settings: { bindings: [...bindingsFor(plan.previous), extra] },
            })
          ),
        }),
        /match no recorded transition stage/
      );
    }
  assert.deepEqual(messages, [
    'undeclared plain_text binding <undeclared binding #17>',
    'undeclared durable_object_namespace binding <undeclared binding #17>',
    'undeclared plain_text binding <undeclared binding #17>',
    'undeclared durable_object_namespace binding <undeclared binding #17>',
    'undeclared plain_text binding <undeclared binding #17>',
    'undeclared durable_object_namespace binding <undeclared binding #17>',
  ]);
});

const COORDINATOR_PREVIOUS = {
  ...LIVE,
  name: 'tuturuuu-deploy-coordinator',
  secrets: [
    'DEPLOY_COORDINATOR_OPERATOR_TOKEN',
    'DEPLOY_COORDINATOR_SATELLITE_CF_READ_TOKEN',
  ],
};

function coordinatorSecretTransition(previousSecrets, targetSecrets, name) {
  return {
    identity: {
      ...COORDINATOR_PREVIOUS,
      ...(name ? { name } : {}),
      secrets: targetSecrets,
    },
    previousIdentity: {
      ...COORDINATOR_PREVIOUS,
      ...(name ? { name } : {}),
      secrets: previousSecrets,
    },
    transition: {
      decision: 'DEPLOY-COORDINATOR-SHORTENER-READBACK-1: add shortener token',
      fields: ['secrets'],
    },
  };
}

test('coordinator secret transition admits DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN', async () => {
  const baseline = coordinatorSecretTransition(COORDINATOR_PREVIOUS.secrets, [
    ...COORDINATOR_PREVIOUS.secrets,
    'DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN',
  ]);
  const secretPlan = settingsPlan(baseline);
  assert.equal(secretPlan.target.name, 'tuturuuu-deploy-coordinator');
  const before = await captureBefore({
    plan: secretPlan,
    ...credentials(liveWorker(secretPlan.previous)),
  });
  assert.equal(before.stage, 'previous');
  const after = await captureAfter({
    plan: secretPlan,
    ...credentials(liveWorker(secretPlan.target)),
  });
  assert.equal(after.stage, 'target');
  compareTransition(secretPlan, before, after);
});

test('coordinator secret transition refuses an unknown secret name', () => {
  const baseline = coordinatorSecretTransition(COORDINATOR_PREVIOUS.secrets, [
    ...COORDINATOR_PREVIOUS.secrets,
    'DEPLOY_COORDINATOR_UNKNOWN_TOKEN',
  ]);
  assert.throws(
    () => settingsPlan(baseline),
    /transition\.fields may add only reviewed coordinator readback secrets/u
  );
});

test('coordinator secret transition refuses removing an existing secret', () => {
  const baseline = coordinatorSecretTransition(COORDINATOR_PREVIOUS.secrets, [
    'DEPLOY_COORDINATOR_OPERATOR_TOKEN',
    'DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN',
  ]);
  assert.throws(
    () => settingsPlan(baseline),
    /transition\.fields may add only reviewed coordinator readback secrets/u
  );
});

test('coordinator secret transition refuses another Worker', () => {
  const baseline = coordinatorSecretTransition(
    COORDINATOR_PREVIOUS.secrets,
    [
      ...COORDINATOR_PREVIOUS.secrets,
      'DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN',
    ],
    'tuturuuu-cron-control'
  );
  assert.throws(
    () => settingsPlan(baseline),
    /transition\.fields may add only reviewed coordinator readback secrets/u
  );
});
