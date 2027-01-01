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
import { CHOICES, type Choices } from '../src/shared/notices/calls.ts';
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
const { KnownChoices } = await import('../src/main/notices/known.ts');
const { startNotices } = await import('../src/main/notices/start.ts');
const followers = followersOf(account);

const choices = Object.fromEntries(
  CHOICES.map((choice) => [choice, true])
) as Choices;
/** Longer than the app waits before it believes that nobody is signed in. */
const believed = () => new Promise((resolve) => setTimeout(resolve, 700));

test('signing out removes what is known, without the page', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'notices-'));
  const { cookies } = website;
  t.after(async () => {
    followers.quit();
    await signIn(null);
    rmSync(folder, { recursive: true });
  });
  const path = join(folder, 'notices.json');
  const isKept = () => readdirSync(folder).includes('notices.json');
  await signIn('anna');
  new KnownChoices(path).keep('anna', choices);
  startNotices(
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
  startNotices(
    folder,
    () => false,
    () => false
  );
  await believed();
  assert.equal(isKept(), false);
});
