import assert from 'node:assert/strict';
import test from 'node:test';
import { withSigner } from './commands.mjs';

test('the disposable signer is discoverable only while signing', () => {
  const original = ['login', 'second'];
  for (const failure of ['none', 'set', 'sign', 'restore']) {
    let current = original;
    let signed = false;
    const run = () =>
      withSigner(
        'temporary',
        original,
        {
          search: () => current,
          set(list) {
            current = list;
            if (failure === 'set') throw new Error('set');
          },
          restore() {
            if (failure !== 'restore') current = original;
          },
        },
        () => {
          assert.deepEqual(current, ['temporary', 'login', 'second']);
          signed = true;
          if (failure === 'sign') throw new Error('sign');
        }
      );
    if (failure === 'none') run();
    else if (failure === 'restore') assert.throws(run, assert.AssertionError);
    else assert.throws(run, { message: failure });
    assert.equal(signed, failure !== 'set');
    if (failure !== 'restore') assert.deepEqual(current, ['login', 'second']);
  }
});
