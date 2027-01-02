import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { clientOf } = await import('../src/main/settings/client-name.ts');
const { accountReads } = await import('../src/main/settings/account-reads.ts');
const { PLAN_READS } = await import('../src/main/settings/plan.ts');
const { SECURITY_READS } = await import('../src/main/settings/security.ts');

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';

function aTable(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const state = { person: 'anna', offline: false, change() {} };
  const host: Parameters<typeof accountReads>[0] = {
    person: async () => ({ person: state.person, session: 'fake' }),
    isOffline: () => state.offline,
    webFor: (_who, _current, renew) => ({
      async fetch(input, init) {
        assert.equal(renew, false);
        const { origin, pathname } = new URL(String(input));
        assert.equal(origin, 'https://tuturuuu.com');
        asked.push(`${init?.method} ${pathname}`);
        state.change();
        return Response.json(answers[pathname] ?? {});
      },
    }),
  };
  const table = accountReads(host, { ...SECURITY_READS, ...PLAN_READS });
  const ask = (name: string, value: unknown = {}) =>
    table.run(name, value, () => true, {
      project: null,
      isCurrent: () => true,
    });
  return { asked, ask, state };
}

const FACTORS = '/api/auth/mfa/totp/factors';
const SESSIONS = '/api/v1/users/sessions';

test('only confirmed authenticator apps count, and an odd answer is never "off"', async () => {
  const answers: Record<string, unknown> = {
    [FACTORS]: {
      all: [
        {
          id: 'secret-id',
          factor_type: 'totp',
          status: 'verified',
          friendly_name: 'My\nphone',
          created_at: '2026-01-02T03:04:05Z',
        },
        { factor_type: 'totp', status: 'unverified', friendly_name: 'Half' },
        { factor_type: 'phone', status: 'verified', friendly_name: 'Other' },
      ],
    },
  };
  const { ask, asked } = aTable(answers);
  assert.deepEqual(await ask('settings.factors'), {
    ok: true,
    value: [{ name: 'My phone', addedAt: '2026-01-02T03:04:05.000Z' }],
  });
  answers[FACTORS] = { all: [] };
  assert.deepEqual(await ask('settings.factors'), { ok: true, value: [] });
  for (const odd of [{}, { all: null }, { all: ['odd'] }, { totp: [] }]) {
    answers[FACTORS] = odd;
    assert.equal((await ask('settings.factors')).ok, false);
  }
  assert.deepEqual([...new Set(asked)], [`GET ${FACTORS}`]);
});

test('the places of a sign-in come without their ids and addresses, this one first', async () => {
  const one = (user_agent: string, updated_at: string, is_current = false) => ({
    ...{ session_id: 'secret-id', ip: '192.0.2.1', created_at: updated_at },
    ...{ user_agent, updated_at, is_current },
  });
  const { ask } = aTable({
    [SESSIONS]: {
      sessions: [
        one('curl/8.0', '2026-01-01T00:00:00Z'),
        one('<b>odd</b>', 'odd'),
        one(`${MAC} Chrome/140.0 Safari/537.36`, '2026-01-03T00:00:00Z'),
        one(`${MAC} Chrome/140.0 Electron/45.0`, '2026-01-02T00:00:00Z', true),
      ],
    },
  });
  const place = { isCurrent: false, name: '', system: '' };
  assert.deepEqual(await ask('settings.sessions'), {
    ok: true,
    value: {
      sessions: [
        {
          ...{ ...place, kind: 'desktop-app', system: 'macOS' },
          ...{ isCurrent: true, lastAt: '2026-01-02T00:00:00.000Z' },
        },
        {
          ...{ ...place, kind: 'browser', name: 'Chrome', system: 'macOS' },
          lastAt: '2026-01-03T00:00:00.000Z',
        },
        {
          ...{ ...place, kind: 'tool', name: 'curl' },
          lastAt: '2026-01-01T00:00:00.000Z',
        },
        { ...place, kind: 'unknown', lastAt: '' },
      ],
      total: 4,
    },
  });
});

test('nothing is asked offline or with anything given, and nothing late is shown', async () => {
  const { ask, asked, state } = aTable({
    [FACTORS]: { all: [] },
    [SESSIONS]: { sessions: [] },
  });
  for (const name of ['settings.factors', 'settings.sessions']) {
    assert.equal((await ask(name, { person: 'ben' })).ok, false);
    state.offline = true;
    assert.equal((await ask(name)).ok, false);
    state.offline = false;
  }
  assert.equal((await ask('settings.other')).ok, false);
  assert.equal((await ask('toString')).ok, false);
  assert.deepEqual(asked, []);
  state.change = () => {
    state.person = 'ben';
  };
  assert.equal((await ask('settings.sessions')).ok, false);
  assert.equal(asked.length, 1);
});

test('a client is named only by names that are known here', () => {
  const name = (text: unknown) => Object.values(clientOf(text)).join('/');
  assert.equal(
    name(`${MAC} Version/19.0 Safari/605.1.15`),
    'browser/Safari/macOS'
  );
  assert.equal(
    name(`${MAC} Chrome/140.0 Safari/537.36 Edg/140.0`),
    'browser/Edge/macOS'
  );
  assert.equal(
    name('Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0'),
    'browser/Firefox/Linux'
  );
  assert.equal(name('Dart/3.9 (dart:io)'), 'app//');
  assert.equal(name('ttr/1.0'), 'tool/Tuturuuu CLI/');
  for (const odd of ['', 'Unknown', null, 7, 'Evil/1.0'])
    assert.equal(name(odd), 'unknown//');
});

const PLAN = '/api/v1/workspaces/personal/billing/upgrade-options';
const CREDITS = '/api/v1/workspaces/personal/ai/credits';
const offer = (tier: string, billingCycle: string | null, price: number) => ({
  ...{ id: `${tier}-${billingCycle}`, tier, billingCycle, price },
  ...{ pricingModel: 'fixed', pricePerSeat: null },
  name: `Tuturuuu Workspace ${tier} ${billingCycle === 'year' ? 'Yearly' : 'Monthly'}`,
});

test('the plan comes with its prices, and one without a clear price is left out', async () => {
  const plans = [
    offer('Pro', 'year', 20_000),
    offer('Pro', 'month', 2_000),
    {
      ...offer('Team', 'month', 0),
      pricingModel: 'seat_based',
      pricePerSeat: 1_250,
    },
    { ...offer('FREE', null, 0), name: 'Free' },
    offer('Odd', 'month', 0),
    offer('Once', null, 500),
  ];
  const answers: Record<string, unknown> = {
    [PLAN]: { billingUrl: 'https://example.invalid', currentPlan: null, plans },
  };
  const { ask } = aTable(answers);
  const free = { name: 'Free', isCurrent: true, isPerSeat: false, prices: [] };
  const team = {
    ...{ name: 'Team', isCurrent: false, isPerSeat: true },
    prices: [{ cycle: 'month', cents: 1_250 }],
  };
  const pro = {
    ...{ name: 'Pro', isCurrent: false, isPerSeat: false },
    prices: [
      { cycle: 'month', cents: 2_000 },
      { cycle: 'year', cents: 20_000 },
    ],
  };
  assert.deepEqual(await ask('settings.plan'), {
    ok: true,
    value: { current: null, offered: [free, team, pro] },
  });
  const currentPlan = {
    ...{
      name: 'Tuturuuu Workspace Pro Monthly',
      tier: 'Pro',
      status: 'active',
    },
    ...{ billingCycle: 'month', seatCount: 3, cancelAtPeriodEnd: true },
    ...{ currentPeriodEnd: '2026-02-01T00:00:00Z', productId: 'Pro-month' },
  };
  answers[PLAN] = { currentPlan, plans };
  assert.deepEqual(await ask('settings.plan'), {
    ok: true,
    value: {
      current: {
        ...{ name: 'Pro', cycle: 'month', seats: 3, isEnding: true },
        until: '2026-02-01T00:00:00.000Z',
      },
      offered: [
        { ...free, isCurrent: false },
        team,
        { ...pro, isCurrent: true },
      ],
    },
  });
  // Without a word about the plan, it is not said to be the free one.
  for (const odd of [{}, { plans }, { plans, currentPlan: {} }]) {
    answers[PLAN] = odd;
    assert.equal((await ask('settings.plan')).ok, false);
  }
});

test('AI credits count what is included, given and bought, never below none', async () => {
  const answers: Record<string, unknown> = {
    [CREDITS]: {
      ...{ remaining: 70, totalAllocated: 100, bonusCredits: 20 },
      periodEnd: '2026-02-01T00:00:00Z',
    },
  };
  const { ask } = aTable(answers);
  const until = '2026-02-01T00:00:00.000Z';
  assert.deepEqual(await ask('settings.credits'), {
    ok: true,
    value: { left: 70, total: 120, until },
  });
  answers[CREDITS] = { remaining: -5, totalAllocated: 100 };
  assert.deepEqual(await ask('settings.credits'), {
    ok: true,
    value: { left: 0, total: 100, until: '' },
  });
  answers[CREDITS] = { totalAllocated: 100 };
  assert.equal((await ask('settings.credits')).ok, false);
});
