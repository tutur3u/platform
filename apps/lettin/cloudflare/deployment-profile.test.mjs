import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentProfile } from './deployment-profile.mjs';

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
