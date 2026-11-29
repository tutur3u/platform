const assert = require('node:assert/strict');
const test = require('node:test');
const { selectedVitestContracts } = require('./ci-contracts.js');

test('plans the workerd suite when fetch policy or Worker fixtures change', () => {
  for (const file of [
    'packages/utils/src/public-fetch/destination.ts',
    'packages/utils/src/public-fetch/worker-dns.ts',
    'packages/utils/test/public-fetch-workerd-egress.mjs',
  ]) {
    const step = selectedVitestContracts([file], {}).find(
      ({ id }) => id === 'vitest:public-fetch-workerd'
    );
    assert.ok(step, file);
    assert.deepEqual(step.explicitVitestTests, [
      'test/public-fetch-workerd.test.mjs',
    ]);
  }
});
