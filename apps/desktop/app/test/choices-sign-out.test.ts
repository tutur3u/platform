import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { followersOf } from './account-store.ts';
import { signIn, website } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { account } = await import('../src/main/active-account.ts');
const { KnownAnswer } = await import('../src/main/known-answer.ts');
const { readKnown } = await import('../src/main/choices/stored.ts');
const { startChoices } = await import('../src/main/choices/start.ts');
const followers = followersOf(account);

/** Longer than the app waits before it believes that nobody is signed in. */
const believed = () => new Promise((resolve) => setTimeout(resolve, 700));

test('signing out or somebody else removes what is known, without the page', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'choices-'));
  const { cookies } = website;
  t.after(async () => {
    followers.quit();
    await signIn(null);
    rmSync(folder, { recursive: true });
  });
  const path = join(folder, 'app-choices.json');
  const isKept = () => readdirSync(folder).includes('app-choices.json');
  await signIn('anna');
  new KnownAnswer(path, readKnown).keep('anna', { 'tasks.sounds': 'no' });
  startChoices(
    folder,
    () => false,
    () => false
  );
  await believed();
  assert.ok(isKept());

  // A sign-in that can't be read is still somebody's.
  const before = readFileSync(path, 'utf8');
  const { get } = cookies;
  cookies.get = async () => [{ name: 'sb-test-auth-token', value: 'damaged' }];
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await believed();
  assert.equal(readFileSync(path, 'utf8'), before);
  cookies.get = get;

  await signIn(null);
  await believed();
  assert.equal(isKept(), false);

  // Somebody who was signed out while the app was closed counts too.
  writeFileSync(path, before);
  startChoices(
    folder,
    () => false,
    () => false
  );
  await believed();
  assert.equal(isKept(), false);

  // And so does another person.
  writeFileSync(path, before);
  await signIn('ben');
  startChoices(
    folder,
    () => false,
    () => false
  );
  await believed();
  assert.equal(isKept(), false);
});
