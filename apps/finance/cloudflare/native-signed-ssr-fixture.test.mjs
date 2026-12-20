import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fixtureWorkspaceId,
  signedSsrFixtureResponse,
} from './signed-ssr-fixture.mjs';

const path = '/rest/v1/workspace_secrets';
const financeOrigin = 'https://finance.tuturuuu.com';
function query() {
  return new URLSearchParams({
    select: '*',
    ws_id: `eq.${fixtureWorkspaceId}`,
    order: 'created_at.desc',
  });
}
function request({
  origin = 'https://finance-fixture.invalid',
  method = 'GET',
  params = query(),
  authorized = true,
  single = false,
  pathname = path,
} = {}) {
  const url = new URL(pathname, origin);
  url.search = params.toString();
  return new Request(url, {
    method,
    headers: {
      ...(authorized
        ? { authorization: 'Bearer synthetic-finance-fixture' }
        : {}),
      ...(single ? { accept: 'application/vnd.pgrst.object+json' } : {}),
    },
  });
}
for (const origin of [
  'https://finance-fixture.invalid',
  'https://finance-ci.supabase.invalid',
]) {
  test(`models empty workspace secrets only on the synthetic origin ${origin}`, async () => {
    const calls = [];
    const response = signedSsrFixtureResponse(
      request({ origin }),
      calls,
      financeOrigin
    );
    assert.ok(response instanceof Response);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
    assert.deepEqual(calls, [path]);
  });
}
test('caps the expected two locale reads without hiding a third request', async () => {
  const calls = [];
  for (let read = 0; read < 2; read++) {
    const response = signedSsrFixtureResponse(request(), calls, financeOrigin);
    assert.ok(response instanceof Response);
    assert.deepEqual(await response.json(), []);
  }
  assert.equal(signedSsrFixtureResponse(request(), calls, financeOrigin), null);
  assert.deepEqual(calls, [path, path]);
});
for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
  test(`does not model workspace-secret method ${method}`, () => {
    const calls = [];
    assert.equal(
      signedSsrFixtureResponse(request({ method }), calls, financeOrigin),
      null
    );
    assert.deepEqual(calls, []);
  });
}
for (const [label, mutate] of [
  ['an unfiltered read', (params) => params.delete('ws_id')],
  [
    'another workspace',
    (params) => params.set('ws_id', 'eq.foreign-workspace'),
  ],
  ['another projection', (params) => params.set('select', 'name,value')],
  ['another order', (params) => params.set('order', 'created_at.asc')],
  ['an extra filter', (params) => params.set('name', 'eq.ENABLE_FEE_LOCK')],
  [
    'duplicate filters',
    (params) => params.append('ws_id', `eq.${fixtureWorkspaceId}`),
  ],
]) {
  test(`leaves ${label} unadmitted`, () => {
    const params = query();
    mutate(params);
    const calls = [];
    assert.equal(
      signedSsrFixtureResponse(request({ params }), calls, financeOrigin),
      null
    );
    assert.deepEqual(calls, []);
  });
}
for (const [label, options] of [
  ['an unlisted host', { origin: 'https://other.invalid' }],
  ['a missing credential header', { authorized: false }],
  ['a singular-row response', { single: true }],
  ['a neighbouring path', { pathname: `${path}-extra` }],
]) {
  test(`does not model ${label}`, () => {
    const calls = [];
    assert.equal(
      signedSsrFixtureResponse(request(options), calls, financeOrigin),
      null
    );
    assert.deepEqual(calls, []);
  });
}

test('models the effective tier RPC for the signed-in fixture workspace', async () => {
  const rpc = '/rest/v1/rpc/_resolve_workspace_tier';
  const calls = [];
  const respond = (origin, args, authorized = true) =>
    signedSsrFixtureResponse(
      new Request(origin + rpc, {
        method: 'POST',
        headers: authorized
          ? { authorization: 'Bearer synthetic-fixture' }
          : {},
        body: JSON.stringify(args),
      }),
      calls,
      financeOrigin
    );
  const origin = 'https://finance-fixture.invalid';
  const args = { p_ws_id: fixtureWorkspaceId };
  const response = await respond(origin, args);
  assert.ok(response instanceof Response);
  assert.equal(await response.json(), 'FREE');
  assert.equal(await respond(origin, { p_ws_id: 'other-workspace' }), null);
  assert.equal(await respond(origin, { ...args, extra: true }), null);
  assert.equal(await respond(origin, args, false), null);
  assert.equal(await respond('https://other.invalid', args), null);
  assert.deepEqual(calls, [rpc]);
});

test('enables invoices only for the exact workspace config query', async () => {
  const pathname = '/rest/v1/workspace_configs';
  const params = new URLSearchParams({
    select: 'value',
    ws_id: `eq.${fixtureWorkspaceId}`,
    id: 'eq.ENABLE_FINANCE_INVOICES',
  });
  const read = async (options = {}, invoicesEnabled = true) => {
    const response = signedSsrFixtureResponse(
      request({ pathname, params, ...options }),
      [],
      financeOrigin,
      '',
      { invoicesEnabled }
    );
    return response.json();
  };

  assert.deepEqual(await read(), [{ value: 'true' }]);
  assert.deepEqual(await read({}, false), []);
  assert.deepEqual(await read({ authorized: false }), []);
  assert.equal(await read({ single: true }), null);
  const duplicate = new URLSearchParams(params);
  duplicate.append('id', 'eq.ENABLE_FINANCE_INVOICES');
  assert.deepEqual(await read({ params: duplicate }), []);
  for (const [key, value] of [
    ['ws_id', 'eq.other-workspace'],
    ['id', 'eq.DEFAULT_CURRENCY'],
    ['select', '*'],
    ['limit', '1'],
  ]) {
    const other = new URLSearchParams(params);
    other.set(key, value);
    assert.deepEqual(await read({ params: other }), []);
  }
});
