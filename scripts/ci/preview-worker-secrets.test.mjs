import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingSecrets } from './preview-worker-secrets.mjs';

test('preview reads only the selected Worker and reports only missing names', () => {
  for (const worker of ['tuturuuu-backend', 'tuturuuu-tanstack-web']) {
    const missing = missingSecrets(
      worker,
      ['A', 'B'],
      'a'.repeat(32),
      (cli, args) => {
        assert.ok(cli.endsWith('/node_modules/.bin/cf'));
        assert.deepEqual(args, [
          'workers',
          'secrets',
          'list',
          '--worker',
          worker,
        ]);
        return { status: 0, stdout: '[{"name":"B"}]' };
      }
    );
    assert.deepEqual(missing, ['A']);
  }
});

test('preview refuses invalid targets and failed or malformed inventories', () => {
  const read = (worker, account, result) =>
    missingSecrets(worker, ['A'], account, () => result);
  const account = 'b'.repeat(32);
  const ok = { status: 0, stdout: '[]' };
  assert.throws(() => read('other', account, ok));
  assert.throws(() => read('tuturuuu-backend', '', ok));
  for (const result of [
    { ...ok, status: 1 },
    ...['bad', '{}', '["A"]', '[{"name":"A"},null]'].map((stdout) => ({
      ...ok,
      stdout,
    })),
  ])
    assert.throws(() => read('tuturuuu-backend', account, result), /inventory/);
});
