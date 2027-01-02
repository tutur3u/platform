// Usage: key.mjs APP. An AI key that the public 1.1.1 saved has to be found in
// the app that `app.mjs` made, and a new one has to be found after a restart.
// Both keys are made up. Ends with 1 as soon as one step is red.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertFresh,
  assertNoPrompt,
  note,
  PATHS,
  picture,
  run,
} from '../desktop-canary/signed-use/mac.mjs';
import {
  call,
  keyPlace,
  readKey,
  saveKey,
} from '../desktop-nightly/lumen-use.mjs';
import {
  addKey,
  assertRemovedKey,
  assertSavedKey,
  assertStopped,
  EARLIER,
  engineOf,
  need,
  NEWER,
  openNew,
  removeKey,
  TARGET,
} from '../desktop-stable/made-up.mjs';
import { keysIn } from '../desktop-stable/proof.mjs';
import { openEntry, prepare } from './older.mjs';

const [app] = process.argv.slice(2);
/** Under this name the engine keeps keys. */
const SERVICE = 'com.tutur3u.lumen';
const ENGINE = 'Contents/Resources/lumen/lumen';
const zip = join(process.env.RUNNER_TEMP, 'older.zip');
const madeUp = () => `sk-made-up-${randomBytes(8).toString('hex')}`;
const first = madeUp();
mkdirSync(PATHS.shown, { recursive: true });
let started;
let session;

async function part(name, action) {
  try {
    console.log(`OK   ${name}: ${(await action()) ?? ''}`);
    picture(name.replace(/[^a-z0-9]+/giu, '-'));
  } catch (error) {
    note(`${name}: ${error?.stack ?? error}`);
    console.log(`MISS ${name}: ${error?.message ?? error}`);
    picture('red');
    process.exit(1);
  }
}
const saved = () =>
  keysIn(run('security', 'dump-keychain', PATHS.keychain), SERVICE);
const quit = async () => {
  await started.quit();
  await assertStopped('Something still runs');
};
/** The number of the key that 1.1.1 saved, and of the one after it. */
let before;
let slot;
async function found() {
  need((await keyPlace(session)) === 'keychain', 'The key has no place');
  const read = await readKey(session);
  need(read === '200', `The saved key is not found: ${read}`);
  assertNoPrompt();
  return `${saved().length} in the keychain`;
}
async function active() {
  const { value } = await call(session, 'GET', 'keys');
  return value.providers.find(({ name }) => name === 'openai').active;
}
async function open() {
  started = await openNew();
  await started.home();
  session = await engineOf(started, NEWER);
}

await part('1.1.1 saves a key', async () => {
  assertFresh(TARGET);
  await prepare(app, zip);
  run('ditto', '-x', '-k', zip, '/Applications');
  started = await openNew();
  await started.firstPage();
  session = await engineOf(started, EARLIER);
  const answer = await saveKey(session, first);
  need(answer === '200', `The key was not saved: ${answer}`);
  const said = await found();
  before = await active();
  await quit();
  return said;
});
await part('the same key is open to an app without a certificate', () => {
  const keys = saved();
  need(keys.length === 1, 'There is another number of keys');
  const account = keys[0].split(' ')[0];
  const entry = ['-a', account, '-s', SERVICE, PATHS.keychain];
  run('security', 'delete-generic-password', ...entry);
  openEntry(join(app, ENGINE), account, SERVICE, first);
  need(saved()[0]?.startsWith(`${account} `), 'The key has another name');
});
await part('the new version starts', async () => {
  rmSync(TARGET.app, { force: true, recursive: true });
  run('ditto', app, TARGET.app);
  await open();
});
await part('the key of 1.1.1 is found', found);
await part('a new key is saved', async () => {
  slot = await addKey(started, madeUp(), NEWER);
});
await part('the new version starts again', async () => {
  await quit();
  await open();
});
await part('the new key is found after the restart', () =>
  assertSavedKey(started, slot, NEWER)
);
await part('both keys are still there', () =>
  need(saved().length === 2, 'A key is gone')
);
let others;
await part('the new key is removed', async () => {
  others = await removeKey(started, slot, NEWER);
  return `${saved().length} in the keychain`;
});
await part('it is still gone after a restart', async () => {
  await quit();
  await open();
  await assertRemovedKey(started, slot, others, NEWER, before);
});
await part('the key of 1.1.1 is removed', async () => {
  others = await removeKey(started, before, NEWER);
  return `${saved().length} in the keychain`;
});
await part('that key is still gone after a restart', async () => {
  await quit();
  await open();
  await assertRemovedKey(started, before, others, NEWER);
});
await part('the end', quit);
console.log('PASS key');
process.exit(0);
