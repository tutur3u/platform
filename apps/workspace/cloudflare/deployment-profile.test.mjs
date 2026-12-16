import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentProfile } from './deployment-profile.mjs';

test('staging stays separate from production and remains noindex', () => {
  assert.deepEqual(deploymentProfile(), {
    name: 'tuturuuu-workspace-vite-staging',
    vars: { TUTURUUU_NOINDEX: '1' },
  });
  assert.deepEqual(deploymentProfile('production'), {
    name: 'tuturuuu-workspace',
    vars: {
      INTERNAL_WEB_API_ORIGIN: 'https://tuturuuu.com',
      NEXT_PUBLIC_APP_URL: 'https://workspace.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      TUTURUUU_NOINDEX: '1',
    },
  });
  assert.throws(() => deploymentProfile('prod'), /Unknown/);
  assert.throws(() => deploymentProfile(''), /Unknown/);
});
