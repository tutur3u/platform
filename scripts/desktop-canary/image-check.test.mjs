import assert from 'node:assert/strict';
import test from 'node:test';
import { checkImage } from './image-check.mjs';

test('image cleanup runs once and retains both errors in order', async () => {
  const inspection = new Error('private inspection output');
  const cleanup = new Error('private cleanup output');
  const messages = [];
  let attempts = 0;
  await assert.rejects(
    checkImage(
      async () => {
        throw inspection;
      },
      () => {
        attempts++;
        throw cleanup;
      },
      (message) => messages.push(message)
    ),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.cause, inspection);
      assert.deepEqual(error.errors, [inspection, cleanup]);
      return true;
    }
  );
  assert.equal(attempts, 1);
  assert.deepEqual(messages, [
    'Canary disk image inspection failed',
    'Canary disk image cleanup failed',
  ]);
});

test('either image failure alone stops signing with its original error', async () => {
  const failure = new Error('private path');
  const fail = () => Promise.reject(failure);
  const pass = () => {};
  const original = (error) => error === failure;
  await assert.rejects(checkImage(fail, pass, pass), original);
  await assert.rejects(checkImage(pass, fail, pass), original);
});

test('a successful inspection still cleans up before signing continues', async () => {
  const steps = [];
  await checkImage(
    () => steps.push('inspect'),
    () => steps.push('cleanup')
  );
  assert.deepEqual(steps, ['inspect', 'cleanup']);
});
