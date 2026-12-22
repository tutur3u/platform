import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRequiredBindings,
  TASKS_REQUIRED_BINDINGS,
} from './tasks-cf-upload.mjs';

test('a version without the encryption key or another required name is refused', () => {
  assert.ok(TASKS_REQUIRED_BINDINGS.includes('ENCRYPTION_MASTER_KEY'));
  const version = (names) => ({
    resources: { bindings: names.map((name) => ({ name })) },
  });
  assertRequiredBindings(version(TASKS_REQUIRED_BINDINGS));
  for (const missing of TASKS_REQUIRED_BINDINGS)
    assert.throws(
      () =>
        assertRequiredBindings(
          version(TASKS_REQUIRED_BINDINGS.filter((name) => name !== missing))
        ),
      new RegExp(`missing ${missing}$`, 'u')
    );
});
