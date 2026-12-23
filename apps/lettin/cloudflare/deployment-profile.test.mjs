import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentProfile, e2eLoopbackBuild } from './deployment-profile.mjs';

test('defaults to the noindex staging Worker profile', () => {
  assert.deepEqual(deploymentProfile(), {
    name: 'tuturuuu-lettin-vite-staging',
    vars: {
      NEXT_PUBLIC_APP_URL: 'https://lettin.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      TUTURUUU_NOINDEX: '1',
    },
  });
});

test('selects the route-free production tuturuuu-lettin profile', () => {
  assert.deepEqual(deploymentProfile('production'), {
    name: 'tuturuuu-lettin',
    vars: {
      NEXT_PUBLIC_APP_URL: 'https://lettin.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      TUTURUUU_NOINDEX: '0',
    },
  });
});

test('rejects unknown profile names', () => {
  assert.throws(() => deploymentProfile('preview'), /Unknown lettin/);
});

test('allows the loopback build only for an explicit staging profile', () => {
  const flag = { VITE_LETTIN_E2E_LOOPBACK: '1' };
  assert.equal(e2eLoopbackBuild({}), false);
  assert.equal(
    e2eLoopbackBuild({ VITE_LETTIN_NATIVE_PROFILE: 'production' }),
    false
  );
  assert.equal(
    e2eLoopbackBuild({ ...flag, VITE_LETTIN_NATIVE_PROFILE: 'staging' }),
    true
  );
  for (const env of [
    flag,
    { ...flag, VITE_LETTIN_NATIVE_PROFILE: 'production' },
    { VITE_LETTIN_E2E_LOOPBACK: '', VITE_LETTIN_NATIVE_PROFILE: 'staging' },
    { VITE_LETTIN_E2E_LOOPBACK: 'true', VITE_LETTIN_NATIVE_PROFILE: 'staging' },
  ])
    assert.throws(() => e2eLoopbackBuild(env), /requires/u);
});
