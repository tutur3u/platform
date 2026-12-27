import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { signIn } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { accountServices } = await import('../src/main/val/account.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { enrollment } = await import('../src/main/val/enroll.ts');

test('the production service factory registers no Val calls without a backend', async () => {
  await signIn('test');
  let opens = 0;
  const { val } = accountServices(
    () => null,
    () => {},
    () => {},
    () => {
      opens++;
      return null;
    }
  );
  assert.deepEqual(val, []);
  const ask = createOwnCalls(val, () => true);
  for (const name of [
    'switch',
    'keyState',
    'catalogue',
    'accept',
    'withdraw',
    'enroll',
    'remove',
    'review',
    'list',
    'cancel',
  ]) {
    const result = await ask(
      'val.' + name,
      {},
      { page: { project: null, isCurrent: () => true }, wasClicked: () => true }
    );
    assert.equal(result.ok, false);
  }
  assert.equal(opens, 0);
});

test('native entry only returns status and loses authority on lock', async () => {
  const abort = new AbortController();
  const session = {
    keys: 'all' as const,
    signal: abort.signal,
    current: () => true,
    cancelVal: () => abort.abort(),
  };
  let entered = false;
  const run = enrollment(() => ({}) as never, {
    keychainOnly: () => true,
    async enrollNative(input) {
      entered = true;
      assert.equal(input.destination, 'val.rmit.edu.au');
      assert.ok(input.current());
      setLocked(true);
      assert.equal(input.current(), false);
      assert.ok(input.signal.aborted);
      return 'cancelled';
    },
  });
  try {
    assert.equal(await run(session, () => true, abort.signal), 'unknown');
    assert.equal(entered, true);
  } finally {
    setLocked(false);
  }
});

test('a save acknowledged after session loss has an unknown outcome', async () => {
  const abort = new AbortController();
  const session = {
    keys: 'all' as const,
    signal: abort.signal,
    current: () => !abort.signal.aborted,
    cancelVal: () => abort.abort(),
  };
  const run = enrollment(() => ({}) as never, {
    keychainOnly: () => true,
    async enrollNative() {
      abort.abort();
      return 'saved';
    },
  });
  assert.equal(await run(session, () => true, abort.signal), 'unknown');
});
