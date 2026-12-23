import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import {
  allowedNewBinding,
  STRICT_NEW_BINDINGS,
} from './strict-binding-allowance.mjs';
import { verifyVersion } from './void-cf-publisher.mjs';

const ROADMAP = 'tuturuuu-roadmap';
const DAY_PLAN_URL = 'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan';
const STORE = 'https://store.tuturuuu.com';
const SUPABASE = 'https://nzamlzqfdwaaxdefwraj.supabase.co';
const WEB = 'https://tuturuuu.com';

const tasks = (overrides = {}) => ({
  name: 'ROADMAP_TASKS',
  type: 'service',
  service: 'tuturuuu-tasks',
  environment: 'production',
  ...overrides,
});
const dayPlanUrl = (overrides = {}) => ({
  name: 'ROADMAP_DAY_PLAN_URL',
  type: 'plain_text',
  text: DAY_PLAN_URL,
  ...overrides,
});

// The serving Roadmap version: one variable, no Tasks binding.
const live = () => ({
  migration_tag: 'roadmap-activity-v1',
  bindings: [
    { name: 'ROADMAP_REFRESH_ENABLED', type: 'plain_text', text: 'true' },
  ],
});

/** Strict verification of an upload adding `added` to the serving bindings. */
function strictCheck(added, { worker = ROADMAP, env } = {}) {
  const emitted = {
    ROADMAP_REFRESH_ENABLED: { type: 'text', value: 'true' },
  };
  for (const binding of added)
    emitted[binding.name] =
      binding.type === 'service'
        ? {
            type: 'worker',
            worker: binding.service,
            exportName: binding.entrypoint,
          }
        : { type: 'text', value: binding.text };
  const uploaded = live();
  uploaded.bindings.push(...added);
  return verifyVersion({
    workerConfig: { env: env ?? emitted },
    receipt: {
      worker,
      migrationTag: 'roadmap-activity-v1',
      varOverrides: [],
    },
    uploaded,
    live: live(),
    strict: true,
  });
}

test('the allowance lists exactly the reviewed bindings', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(STRICT_NEW_BINDINGS)), {
    'tuturuuu-roadmap': {
      ROADMAP_TASKS: { type: 'service', service: 'tuturuuu-tasks' },
      ROADMAP_DAY_PLAN_URL: { type: 'plain_text', text: DAY_PLAN_URL },
    },
    'tuturuuu-ai': {
      ABUSE_GUARD: {
        type: 'service',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
      ABUSE_GUARD_FAMILIES: { type: 'plain_text', text: 'proxy' },
      TUTURUUU_SERVICE_NAME: { type: 'plain_text', text: 'tuturuuu-ai' },
    },
    'tuturuuu-rewise': {
      AI_BYOK_ENABLED: { type: 'plain_text', text: 'false' },
      TUTURUUU_SERVICE_NAME: { type: 'plain_text', text: 'tuturuuu-rewise' },
    },
    'tuturuuu-storefront': {
      NEXT_PUBLIC_STOREFRONT_APP_URL: {
        type: 'plain_text',
        text: STORE,
      },
      NEXT_PUBLIC_SUPABASE_URL: { type: 'plain_text', text: SUPABASE },
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: {
        type: 'plain_text',
        textSha256:
          'dd70605c3f4225752f95c2ba3125e229d83ad9f6c557045c5bedb44ee2d056f2',
      },
    },
    'tuturuuu-git': {
      ABUSE_GUARD: {
        type: 'service',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
      ABUSE_GUARD_FAMILIES: { type: 'plain_text', text: 'proxy' },
    },
    'tuturuuu-inventory': {
      TUTURUUU_SERVICE_NAME: { type: 'plain_text', text: 'tuturuuu-inventory' },
    },
    'tuturuuu-pay': {
      ABUSE_GUARD: {
        type: 'service',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
    },
  });
  assert.ok(Object.isFrozen(STRICT_NEW_BINDINGS));
  assert.ok(Object.isFrozen(STRICT_NEW_BINDINGS[ROADMAP]));
  assert.ok(Object.isFrozen(STRICT_NEW_BINDINGS[ROADMAP].ROADMAP_TASKS));
});

test('positive control: strict admits the exact Roadmap Day Plan bindings', () => {
  assert.equal(allowedNewBinding(ROADMAP, tasks()), true);
  assert.equal(
    allowedNewBinding(ROADMAP, tasks({ environment: undefined })),
    true
  );
  assert.equal(allowedNewBinding(ROADMAP, dayPlanUrl()), true);
  assert.deepEqual(strictCheck([tasks(), dayPlanUrl()]), []);
});

test('negative control: strict without the allowance refuses both bindings', () => {
  assert.deepEqual(strictCheck([tasks(), dayPlanUrl()], { worker: 'other' }), [
    'ROADMAP_TASKS: absent from the serving version',
    'ROADMAP_DAY_PLAN_URL: absent from the serving version',
  ]);
});

test('another Tasks service target is refused', () => {
  for (const service of ['tuturuuu-web', 'tuturuuu-tasks-staging', ''])
    assert.deepEqual(strictCheck([tasks({ service }), dayPlanUrl()]), [
      'ROADMAP_TASKS: absent from the serving version',
    ]);
});

test('a Tasks entrypoint or another binding type is refused', () => {
  assert.deepEqual(
    strictCheck([tasks({ entrypoint: 'Admin' }), dayPlanUrl()]),
    ['ROADMAP_TASKS: absent from the serving version']
  );
  assert.equal(
    allowedNewBinding(ROADMAP, {
      name: 'ROADMAP_TASKS',
      type: 'plain_text',
      text: 'tuturuuu-tasks',
    }),
    false
  );
  assert.equal(allowedNewBinding(ROADMAP, tasks({ extra: 'field' })), false);
});

test('unset fields read back as null still match the allowance', () => {
  assert.equal(allowedNewBinding(ROADMAP, tasks({ entrypoint: null })), true);
  assert.equal(
    allowedNewBinding(ROADMAP, tasks({ entrypoint: undefined })),
    true
  );
  assert.deepEqual(
    strictCheck([tasks({ entrypoint: null }), dayPlanUrl()]),
    []
  );
  assert.equal(allowedNewBinding(ROADMAP, tasks({ entrypoint: 'X' })), false);
  assert.equal(allowedNewBinding(ROADMAP, dayPlanUrl({ text: null })), false);
  assert.equal(allowedNewBinding(ROADMAP, tasks({ service: null })), false);
});

test('only the production environment or none is admitted', () => {
  assert.equal(allowedNewBinding(ROADMAP, tasks({ environment: null })), true);
  for (const environment of ['staging', 'preview', ''])
    assert.equal(allowedNewBinding(ROADMAP, tasks({ environment })), false);
  assert.deepEqual(
    strictCheck([tasks({ environment: 'staging' }), dayPlanUrl()]),
    ['ROADMAP_TASKS: absent from the serving version']
  );
});

test('another Day Plan URL is refused', () => {
  for (const text of [
    'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan/',
    'https://evil.example/tasks/api/v1/roadmap/day-plan',
    'http://tuturuuu.com/tasks/api/v1/roadmap/day-plan',
    'https://tuturuuu.com/tasks/api/v1/roadmap/other',
  ])
    assert.deepEqual(strictCheck([tasks(), dayPlanUrl({ text })]), [
      'ROADMAP_DAY_PLAN_URL: absent from the serving version',
    ]);
});

test('another binding name or another service on Roadmap is refused', () => {
  const renamed = tasks({ name: 'ROADMAP_WEB' });
  const otherService = {
    name: 'ROADMAP_WEB',
    type: 'service',
    service: 'tuturuuu-web',
  };
  assert.deepEqual(strictCheck([tasks(), dayPlanUrl(), renamed]), [
    'ROADMAP_WEB: absent from the serving version',
  ]);
  assert.deepEqual(strictCheck([tasks(), dayPlanUrl(), otherService]), [
    'ROADMAP_WEB: absent from the serving version',
  ]);
  assert.deepEqual(
    strictCheck([tasks(), dayPlanUrl(), dayPlanUrl({ name: 'OTHER_URL' })]),
    ['OTHER_URL: absent from the serving version']
  );
});

test('another app cannot use the Roadmap allowance', () => {
  for (const worker of ['tuturuuu-tasks', 'tuturuuu-learn', 'roadmap', ''])
    assert.deepEqual(strictCheck([tasks(), dayPlanUrl()], { worker }), [
      'ROADMAP_TASKS: absent from the serving version',
      'ROADMAP_DAY_PLAN_URL: absent from the serving version',
    ]);
  assert.equal(allowedNewBinding(undefined, tasks()), false);
  assert.equal(allowedNewBinding('__proto__', tasks()), false);
  assert.equal(allowedNewBinding(ROADMAP, undefined), false);
});

test('the allowance never excuses a binding that differs from serving', () => {
  const before = live();
  before.bindings.push(tasks({ service: 'tuturuuu-web' }));
  const uploaded = live();
  uploaded.bindings.push(tasks(), dayPlanUrl());
  assert.deepEqual(
    verifyVersion({
      workerConfig: {
        env: {
          ROADMAP_REFRESH_ENABLED: { type: 'text', value: 'true' },
          ROADMAP_TASKS: { type: 'worker', worker: 'tuturuuu-tasks' },
          ROADMAP_DAY_PLAN_URL: { type: 'text', value: DAY_PLAN_URL },
        },
      },
      receipt: {
        worker: ROADMAP,
        migrationTag: 'roadmap-activity-v1',
        varOverrides: [],
      },
      uploaded,
      live: before,
      strict: true,
    }),
    ['ROADMAP_TASKS: differs from the serving version']
  );
});

test('Rewise admits only its service name and BYOK off', () => {
  const REWISE = 'tuturuuu-rewise';
  const text = (name, value) => ({ name, type: 'plain_text', text: value });
  assert.equal(
    allowedNewBinding(REWISE, text('AI_BYOK_ENABLED', 'false')),
    true
  );
  assert.equal(
    allowedNewBinding(REWISE, text('TUTURUUU_SERVICE_NAME', REWISE)),
    true
  );
  for (const binding of [
    text('AI_BYOK_ENABLED', 'true'),
    text('AI_BYOK_ENABLED', ''),
    text('TUTURUUU_SERVICE_NAME', 'tuturuuu-rewise-vite-staging'),
    text('TUTURUUU_SERVICE_NAME', 'tuturuuu-ai'),
    text('ABUSE_GUARD_FAMILIES', 'proxy'),
    { name: 'AI_BYOK_ENABLED', type: 'secret_text' },
  ])
    assert.equal(allowedNewBinding(REWISE, binding), false, binding.text);
  for (const worker of ['tuturuuu-ai', 'tuturuuu-web', 'rewise'])
    assert.equal(
      allowedNewBinding(worker, text('AI_BYOK_ENABLED', 'false')),
      false
    );
});

test('Inventory admits only its production service name', () => {
  const INVENTORY = 'tuturuuu-inventory';
  const text = (name, value) => ({ name, type: 'plain_text', text: value });
  assert.equal(
    allowedNewBinding(INVENTORY, text('TUTURUUU_SERVICE_NAME', INVENTORY)),
    true
  );
  for (const binding of [
    text('TUTURUUU_SERVICE_NAME', 'tuturuuu-inventory-vite-staging'),
    text('TUTURUUU_SERVICE_NAME', 'tuturuuu-pay'),
    text('TUTURUUU_SERVICE_NAME', ''),
    text('TUTURUUU_NOINDEX', '0'),
    text('ABUSE_GUARD_FAMILIES', 'proxy,ratelimit,integrity'),
    { name: 'TUTURUUU_SERVICE_NAME', type: 'secret_text' },
    { ...text('TUTURUUU_SERVICE_NAME', INVENTORY), environment: 'staging' },
  ])
    assert.equal(
      allowedNewBinding(INVENTORY, binding),
      false,
      JSON.stringify(binding)
    );
  for (const worker of [
    'tuturuuu-pay',
    'tuturuuu-web',
    'inventory',
    'tuturuuu-inventory-vite-staging',
  ])
    assert.equal(
      allowedNewBinding(worker, text('TUTURUUU_SERVICE_NAME', INVENTORY)),
      false
    );
});

test('a strict Pay publish adds its exact abuse guard and nothing else', () => {
  const PAY = 'tuturuuu-pay';
  const guard = (overrides = {}) => ({
    name: 'ABUSE_GUARD',
    type: 'service',
    service: 'tuturuuu-abuse-guard',
    entrypoint: 'AbuseGuardEntrypoint',
    ...overrides,
  });
  for (const environment of ['production', null, undefined]) {
    const binding = guard({ environment });
    assert.equal(allowedNewBinding(PAY, binding), true, environment);
    assert.deepEqual(strictCheck([binding], { worker: PAY }), []);
  }
  // The emitted configuration agrees with every upload here, so only the
  // reviewed entry refuses it.
  const refused = (binding, worker = PAY) => {
    const label = `${worker} ${JSON.stringify(binding)}`;
    assert.equal(allowedNewBinding(worker, binding), false, label);
    assert.deepEqual(
      strictCheck([binding], { worker }),
      [`${binding.name}: absent from the serving version`],
      label
    );
  };
  for (const overrides of [
    { name: 'GUARD' },
    { name: 'ABUSE_GUARD_FAMILIES' },
    { service: 'tuturuuu-web' },
    { service: 'tuturuuu-abuse-guard-staging' },
    { entrypoint: undefined },
    { entrypoint: null },
    { entrypoint: '' },
    { entrypoint: 'Admin' },
    { environment: '' },
    { environment: 'staging' },
    { environment: 'preview' },
    { cross_account_grant: 'grant' },
    // Only null and a missing field read as unset.
    { cross_account_grant: '' },
    { cross_account_grant: false },
    { cross_account_grant: 0 },
    { props: {} },
  ])
    refused(guard(overrides));
  refused({ name: 'ABUSE_GUARD', type: 'plain_text', text: 'proxy' });
  refused({ name: 'ABUSE_GUARD_FAMILIES', type: 'plain_text', text: 'proxy' });
  for (const worker of [
    'tuturuuu-pay-staging',
    'tuturuuu-pay-vite-staging',
    'tuturuuu-inventory',
    'pay',
  ])
    refused(guard(), worker);
  assert.deepEqual(
    strictCheck(
      [
        guard(),
        { name: 'ABUSE_GUARD_FAMILIES', type: 'plain_text', text: 'proxy' },
      ],
      { worker: PAY }
    ),
    ['ABUSE_GUARD_FAMILIES: absent from the serving version']
  );
});

const PAY = 'tuturuuu-pay';
const PAY_GUARD = {
  name: 'ABUSE_GUARD',
  type: 'service',
  service: 'tuturuuu-abuse-guard',
  entrypoint: 'AbuseGuardEntrypoint',
};
/** The Pay guard and every single-field change of it. */
const payGuards = () => {
  const { service, entrypoint } = PAY_GUARD;
  const changes = [
    ...['images', 'plain_text', ['service'], null, undefined].map((type) => ({
      type,
    })),
    ...['tuturuuu-web', '', [service], null, undefined].map((value) => ({
      service: value,
    })),
    ...['Admin', '', [entrypoint], null, undefined].map((value) => ({
      entrypoint: value,
    })),
    ...['cross_account_grant', 'props', 'some_future_field'].flatMap((field) =>
      ['grant', '', false, 0, {}, { limit: 1 }, null].map((value) => ({
        [field]: value,
      }))
    ),
  ];
  return [PAY_GUARD, ...changes.map((change) => ({ ...PAY_GUARD, ...change }))];
};
// cf reads an unset field back as null or omits it.
const stated = (binding) =>
  Object.fromEntries(
    Object.entries(binding).filter(([, value]) => value != null)
  );

test('only the exact Pay guard, as plain text values, is an allowed addition', () => {
  for (const binding of payGuards())
    assert.equal(
      allowedNewBinding(PAY, binding),
      isDeepStrictEqual(stated(binding), PAY_GUARD),
      JSON.stringify(binding)
    );
  // Names every object inherits are not entries.
  const inherited = ['toString', 'constructor', '__proto__'];
  const none = ['', null, undefined, ...inherited];
  for (const name of [['ABUSE_GUARD'], 'abuse_guard', ...none]) {
    assert.equal(allowedNewBinding(PAY, { ...PAY_GUARD, name }), false);
    assert.equal(allowedNewBinding(PAY, { name }), false);
  }
  for (const worker of [[PAY], 'Tuturuuu-pay', ...none]) {
    assert.equal(allowedNewBinding(worker, PAY_GUARD), false);
    for (const name of inherited)
      assert.equal(allowedNewBinding(worker, { name }), false);
    assert.deepEqual(strictCheck([PAY_GUARD], { worker }), [
      'ABUSE_GUARD: absent from the serving version',
    ]);
  }
  for (const environment of [
    ...['production', null, undefined],
    ...['', ' production', 'Production', 'staging', ['production'], [], {}],
    ...[0, false, true],
  ]) {
    const added = { ...PAY_GUARD, environment };
    const allowed = environment == null || environment === 'production';
    const label = JSON.stringify(environment);
    assert.equal(allowedNewBinding(PAY, added), allowed, label);
    assert.deepEqual(
      strictCheck([added], { worker: PAY }),
      allowed ? [] : ['ABUSE_GUARD: absent from the serving version'],
      label
    );
  }
  for (const binding of [null, undefined, {}])
    assert.equal(allowedNewBinding(PAY, binding), false);
});

test('a strict Pay upload is the emitted guard, and new or unchanged', () => {
  const service = (worker, exportName) => ({
    type: 'worker',
    worker,
    exportName,
  });
  const emissions = [
    undefined,
    service(PAY_GUARD.service, PAY_GUARD.entrypoint),
    service('tuturuuu-web', PAY_GUARD.entrypoint),
    service(undefined, PAY_GUARD.entrypoint),
    service(null, PAY_GUARD.entrypoint),
    service('', PAY_GUARD.entrypoint),
    service(PAY_GUARD.service, 'Admin'),
    service(PAY_GUARD.service, undefined),
    service(PAY_GUARD.service, null),
    service(PAY_GUARD.service, [PAY_GUARD.entrypoint]),
    service([PAY_GUARD.service], PAY_GUARD.entrypoint),
    service(PAY_GUARD.service, ''),
    { type: 'images' },
    { type: 'text', value: 'proxy' },
    { type: 'unsupported' },
    {},
  ];
  // What the build emitted, restated here independently of the publisher.
  const emits = (emitted, uploaded) => {
    if (!emitted || !uploaded) return !emitted && !uploaded;
    const same = (a, b) => (a ?? null) === (b ?? null);
    if (emitted.type === 'images') return uploaded.type === 'images';
    if (emitted.type === 'text')
      return uploaded.type === 'plain_text' && uploaded.text === emitted.value;
    return (
      emitted.type === 'worker' &&
      uploaded.type === 'service' &&
      same(uploaded.service, emitted.worker) &&
      same(uploaded.entrypoint, emitted.exportName)
    );
  };
  const read = (binding) => JSON.parse(JSON.stringify(binding));
  const bindings = [undefined, ...payGuards()];
  let accepted = 0;
  for (const serving of bindings)
    for (const uploaded of bindings)
      for (const emitted of emissions) {
        const problems = verifyVersion({
          workerConfig: { env: emitted ? { ABUSE_GUARD: emitted } : {} },
          receipt: { worker: PAY, migrationTag: null, varOverrides: [] },
          uploaded: { bindings: uploaded ? [uploaded] : [] },
          live: { bindings: serving ? [serving] : [] },
          strict: true,
        });
        const continues = serving
          ? uploaded && isDeepStrictEqual(read(serving), read(uploaded))
          : !uploaded || isDeepStrictEqual(stated(uploaded), PAY_GUARD);
        const expected = Boolean(continues) && emits(emitted, uploaded);
        assert.equal(
          problems.length === 0,
          expected,
          JSON.stringify({ serving, uploaded, emitted, problems })
        );
        accepted += Number(expected);
      }
  assert.ok(accepted > 1);
});

test('every allowance entry is frozen, so a runtime edit cannot widen it', () => {
  for (const [worker, bindings] of Object.entries(STRICT_NEW_BINDINGS)) {
    assert.ok(Object.isFrozen(bindings), worker);
    for (const [name, shape] of Object.entries(bindings))
      assert.ok(Object.isFrozen(shape), `${worker} ${name}`);
  }
});

test('Storefront admits its two public URLs, exactly', () => {
  const STOREFRONT = 'tuturuuu-storefront';
  const text = (name, value) => ({ name, type: 'plain_text', text: value });
  assert.equal(
    allowedNewBinding(
      STOREFRONT,
      text('NEXT_PUBLIC_STOREFRONT_APP_URL', STORE)
    ),
    true
  );
  assert.equal(
    allowedNewBinding(STOREFRONT, text('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)),
    true
  );
  for (const binding of [
    text('NEXT_PUBLIC_STOREFRONT_APP_URL', 'https://store.tuturuuu.com/'),
    text('NEXT_PUBLIC_STOREFRONT_APP_URL', 'https://evil.example'),
    text('NEXT_PUBLIC_SUPABASE_URL', 'https://other.supabase.co'),
    text('INTERNAL_WEB_API_ORIGIN', 'https://tuturuuu.com'),
    text('NEXT_PUBLIC_APP_URL', STORE),
    { name: 'NEXT_PUBLIC_SUPABASE_URL', type: 'secret_text' },
  ])
    assert.equal(allowedNewBinding(STOREFRONT, binding), false, binding.name);
  for (const worker of ['tuturuuu-rewise', 'tuturuuu-inventory', 'storefront'])
    assert.equal(
      allowedNewBinding(worker, text('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)),
      false
    );
});

test('a digest entry admits only the exact plain text it pins', () => {
  const name = 'PUBLIC_KEY';
  const value = 'sb_publishable_fixture';
  const textSha256 = createHash('sha256').update(value).digest('hex');
  const allowances = { app: { [name]: { type: 'plain_text', textSha256 } } };
  const admits = (binding, worker = 'app') =>
    allowedNewBinding(worker, { name, ...binding }, allowances);

  assert.equal(admits({ type: 'plain_text', text: value }), true);
  assert.equal(
    admits({ type: 'plain_text', text: value, environment: 'production' }),
    true
  );
  for (const binding of [
    { type: 'plain_text', text: `${value} ` },
    { type: 'plain_text', text: textSha256 },
    { type: 'plain_text', text: '' },
    { type: 'plain_text', text: [value] },
    { type: 'plain_text', text: null },
    { type: 'plain_text' },
    { type: 'plain_text', textSha256 },
    { type: 'plain_text', text: value, textSha256 },
    { type: 'plain_text', text: value, extra: true },
    { type: 'plain_text', text: value, environment: 'staging' },
    { type: 'secret_text', text: value },
    { type: 'secret_text' },
    { text: value },
  ])
    assert.equal(admits(binding), false, JSON.stringify(binding));
  assert.equal(admits({ type: 'plain_text', text: value }, 'other'), false);
  // The Storefront entry pins a digest, so no value in this file satisfies it.
  for (const text of [value, 'sb_publishable_storefront_fixture_only', ''])
    assert.equal(
      allowedNewBinding('tuturuuu-storefront', {
        name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
        type: 'plain_text',
        text,
      }),
      false
    );
});

test('Workspace has no plain origin binding allowance', () => {
  const WORKSPACE = 'tuturuuu-workspace';
  const text = (name, value) => ({ name, type: 'plain_text', text: value });
  assert.deepEqual(
    strictCheck([text('INTERNAL_WEB_API_ORIGIN', WEB)], { worker: WORKSPACE }),
    [
      'INTERNAL_WEB_API_ORIGIN: expected at most one inherited Workspace secret',
      'INTERNAL_WEB_API_ORIGIN: absent from the serving version',
    ]
  );
  for (const binding of [
    text('INTERNAL_WEB_API_ORIGIN', 'https://tuturuuu.com/'),
    text('INTERNAL_WEB_API_ORIGIN', 'https://evil.example'),
    text('INTERNAL_WEB_API_ORIGIN', 'http://tuturuuu.com'),
    { name: 'INTERNAL_WEB_API_ORIGIN', type: 'secret_text' },
    text('NEXT_PUBLIC_APP_URL', 'https://workspace.tuturuuu.com'),
    text('TUTURUUU_NOINDEX', '1'),
  ])
    assert.equal(allowedNewBinding(WORKSPACE, binding), false, binding.name);
  for (const worker of ['tuturuuu-storefront', 'tuturuuu-web', 'workspace'])
    assert.equal(
      allowedNewBinding(worker, text('INTERNAL_WEB_API_ORIGIN', WEB)),
      false,
      worker
    );
});

test('strict Workspace uploads accept only the exact inherited secret, or none', () => {
  const worker = 'tuturuuu-workspace';
  const name = 'INTERNAL_WEB_API_ORIGIN';
  const secret = { name, type: 'secret_text' };
  const check = (bindings, options = {}) =>
    verifyVersion({
      workerConfig: { env: {} },
      receipt: { worker, varOverrides: [] },
      live: { bindings: [] },
      uploaded: { bindings },
      strict: true,
      ...options,
    });
  assert.deepEqual(check([], { strict: false }), []);
  assert.deepEqual(check([]), []);
  // One the serving version has must still arrive.
  assert.deepEqual(check([], { live: { bindings: [secret] } }), [
    `${name}: differs from the serving version`,
  ]);
  assert.deepEqual(check([{ ...secret, environment: 'production' }]), []);
  for (const live of [{ bindings: [] }, { bindings: [secret] }]) {
    assert.deepEqual(check([secret], { live }), []);
    assert.deepEqual(check([{ ...secret, environment: null }], { live }), []);
    for (const bindings of [
      [secret, secret],
      [{ name, type: 'plain_text', text: WEB }],
      [{ ...secret, environment: 'staging' }],
      [{ ...secret, environment: '' }],
    ])
      assert.ok(
        check(bindings, { live }).includes(
          `${name}: expected at most one inherited Workspace secret`
        )
      );
  }
  const other = { ...secret, name: 'OTHER' };
  assert.ok(check([secret, other]).length);
  assert.ok(check([secret], { live: { bindings: [other] } }).length);
  for (const receipt of [
    { worker: 'workspace', varOverrides: [] },
    { worker, varOverrides: [name] },
  ])
    assert.ok(check([secret], { receipt }).length);
  const workerConfig = { env: { [name]: { type: 'secret' } } };
  assert.ok(check([secret], { workerConfig }).length);
});
