import assert from 'node:assert/strict';
import test from 'node:test';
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
    'tuturuuu-workspace': {
      INTERNAL_WEB_API_ORIGIN: { type: 'plain_text', text: WEB },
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

test('every allowance entry is frozen, so a runtime edit cannot widen it', () => {
  for (const [worker, bindings] of Object.entries(STRICT_NEW_BINDINGS)) {
    assert.ok(Object.isFrozen(bindings), worker);
    for (const [name, shape] of Object.entries(bindings))
      assert.ok(Object.isFrozen(shape), `${worker} ${name}`);
  }
});

test('Storefront admits only its two public URLs, exactly', () => {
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

test('Workspace admits only its plain-text canonical Web origin, exactly', () => {
  const WORKSPACE = 'tuturuuu-workspace';
  const text = (name, value) => ({ name, type: 'plain_text', text: value });
  assert.equal(
    allowedNewBinding(WORKSPACE, text('INTERNAL_WEB_API_ORIGIN', WEB)),
    true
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
