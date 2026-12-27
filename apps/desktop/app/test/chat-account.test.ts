import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { signIn } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { keptForAccount } = await import('../src/main/chat/account.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const PROJECT = '11111111-1111-4111-8111-111111111111';
/** Longer than the app waits until it believes that somebody signed out. */
const SIGNED_OUT_MS = 800;

test('when an account signs out, its unsent text is gone before a page hears of it', async () => {
  const heard: string[] = [];
  await signIn('anna');
  const kept = keptForAccount({ changed: () => heard.push('changed') });
  await sleep(20);
  const read = () => kept.read(PROJECT, null);
  const { whose } = await read();
  await kept.keep(whose, PROJECT, null, 'Of Anna');
  // The same account again, as at each renewal.
  heard.length = 0;
  await signIn('anna');
  assert.deepEqual(heard, []);
  assert.equal((await read()).text, 'Of Anna');

  heard.length = 0;
  await signIn(null);
  await sleep(SIGNED_OUT_MS);
  assert.deepEqual(heard, ['changed']);
  assert.equal((await read()).text, '');
  await assert.rejects(kept.keep(whose, PROJECT, null, 'Late'), {
    message: 'other_account',
  });
  await signIn('binh');
  assert.equal((await read()).text, '');
  await signIn('anna');
  assert.equal((await read()).text, '');
});

test('while the app is locked, unsent text is neither shown nor kept', async (t) => {
  t.after(() => setLocked(false));
  await signIn('anna');
  const kept = keptForAccount({ changed() {} });
  await sleep(20);
  const read = () => kept.read(PROJECT, null);
  const { whose } = await read();
  await kept.keep(whose, PROJECT, null, 'Before');

  setLocked(true);
  const locked = { message: 'locked' };
  await assert.rejects(read(), locked);
  await assert.rejects(kept.keep(whose, PROJECT, null, 'Meanwhile'), locked);

  setLocked(false);
  assert.equal((await read()).text, 'Before');
});

test('disabled restoration never opens or writes a supplied restart file', async () => {
  await signIn('anna');
  let accesses = 0;
  const kept = keptForAccount({
    changed() {},
    get restart() {
      accesses++;
      return undefined;
    },
  });
  await sleep(20);
  const { whose } = await kept.read(PROJECT, null);
  await kept.keep(whose, PROJECT, null, 'Unsent');
  assert.equal((await kept.read(PROJECT, null)).text, 'Unsent');
  assert.equal(accesses, 0);
});
