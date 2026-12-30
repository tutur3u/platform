import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { BaseWindow, seen, View } from './fake-electron.ts';
import { PLACE, settle } from './profile-fixtures.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createProfile, PROFILE_PAGES } =
  await import('../src/main/profile/profile.ts');

const is = (name: string) => ({ person: name, session: name });

/** The menu with a question before the sign-out that is still open. */
async function asking(t: TestContext, who: ReturnType<typeof is> | undefined) {
  seen.contents.length = 0;
  const window = new BaseWindow();
  const opened: string[] = [];
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  const profile = createProfile({
    ...{ window, stage: new View(), bar: new View() },
    ...{ show() {}, focus() {}, focusRow() {} },
    ...{ openNews: null, openNotifications: null, openSettings: null },
    openWeb: (url: string) => opened.push(url),
    now: () => ({ library: '', isHere: true, isFolded: false }),
    isOffline: () => true,
    maySignOut: () => promise,
  } as unknown as Parameters<typeof createProfile>[0]);
  t.after(() => window.destroy());
  profile.belongsTo(who);
  profile.open(PLACE);
  await settle();
  const menu = seen.contents.at(-1);
  assert.ok(menu);
  menu.emit('dom-ready');
  menu.ipc.emit('profile:choose', { senderFrame: menu.mainFrame }, 'signOut');
  await settle();
  assert.deepEqual(opened, []);
  return { opened, profile, reject, resolve };
}

test('a yes of the same sign-in goes to the page that signs out', async (t) => {
  const { opened, resolve } = await asking(t, is('anna'));
  resolve(true);
  await settle();
  assert.deepEqual(opened, [PROFILE_PAGES.signOut]);
});

test('a yes goes nowhere once the sign-in changes, whoever comes then', async (t) => {
  for (const then of [[], ['ben'], ['ben', 'anna'], ['anna']]) {
    const { opened, profile, resolve } = await asking(t, is('anna'));
    // The first change alone is enough, before anybody knows what comes.
    profile.unsure();
    for (const name of then) {
      profile.belongsTo(is(name));
      if (name !== then.at(-1)) profile.unsure();
    }
    resolve(true);
    await settle();
    assert.deepEqual(opened, [], then.join());
  }
});

test('a yes for somebody unknown, and no answer at all, go nowhere', async (t) => {
  const unknown = await asking(t, undefined);
  unknown.resolve(true);
  await settle();
  assert.deepEqual(unknown.opened, []);
  const broken = await asking(t, is('anna'));
  // An unhandled one would end this test as failed.
  broken.reject(new Error('No box'));
  await settle();
  assert.deepEqual(broken.opened, []);
});
