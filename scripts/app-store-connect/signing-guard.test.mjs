import assert from 'node:assert/strict';
import test from 'node:test';
import {
  missingCapabilities,
  readAccount,
  unexpectedChanges,
} from './signing-guard.mjs';

const account = () => ({
  bundle: 'app',
  certificates: [{ id: 'c1', type: 'DISTRIBUTION' }],
  profiles: [{ id: 'p1', type: 'IOS_APP_STORE', bundle: 'app' }],
  bundleIds: [{ id: 'app' }],
  capabilities: [
    { id: 'a', type: 'APPLE_ID_AUTH' },
    { id: 'b', type: 'ASSOCIATED_DOMAINS' },
    { id: 'c', type: 'PUSH_NOTIFICATIONS' },
  ],
  devices: [],
});

test('only Mac store signing assets for this app may be added', () => {
  const after = account();
  after.certificates.push({ id: 'c2', type: 'MAC_INSTALLER_DISTRIBUTION' });
  after.profiles.push({ id: 'p2', type: 'MAC_APP_STORE', bundle: 'app' });
  assert.deepEqual(unexpectedChanges(account(), after).problems, []);
});

test('revocations, development assets and other app changes fail', () => {
  const cases = [
    (value) => value.certificates.pop(),
    (value) => value.profiles.pop(),
    (value) => value.certificates.push({ id: 'x', type: 'DEVELOPMENT' }),
    (value) =>
      value.profiles.push({ id: 'x', type: 'MAC_APP_STORE', bundle: 'other' }),
    (value) =>
      value.profiles.push({
        id: 'x',
        type: 'MAC_APP_DEVELOPMENT',
        bundle: 'app',
      }),
    (value) => value.bundleIds.push({ id: 'x' }),
    (value) => value.capabilities.push({ id: 'x', type: 'ICLOUD' }),
    (value) => value.devices.push({ id: 'x' }),
  ];
  for (const change of cases) {
    const after = account();
    change(after);
    assert.equal(unexpectedChanges(account(), after).problems.length, 1);
  }
});

test('signing is refused while the App ID lacks a capability', () => {
  assert.deepEqual(missingCapabilities(account()), []);
  assert.deepEqual(missingCapabilities({ ...account(), capabilities: [] }), [
    'APPLE_ID_AUTH',
    'ASSOCIATED_DOMAINS',
    'PUSH_NOTIFICATIONS',
  ]);
});

test('the account is read with GET requests for the exact bundle', async () => {
  const requests = [];
  const read = await readAccount(async (url, options) => {
    requests.push([url, options]);
    if (url.startsWith('/v1/bundleIds?'))
      return {
        data: [
          { id: 'app', attributes: { identifier: 'com.tuturuuu.app.mobile' } },
          {
            id: 'watch',
            attributes: {
              identifier: 'com.tuturuuu.app.mobile.watchkitapp',
            },
          },
        ],
      };
    return { data: [] };
  });
  assert.equal(read.bundle, 'app');
  assert.ok(requests.every(([, options]) => options === undefined));
});
