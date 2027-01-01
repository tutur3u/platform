import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Page } from '../src/main/pages/bridge.ts';
import {
  type ChoicesState,
  isMacChoice,
  USUAL_LOCAL,
} from '../src/shared/choices/calls.ts';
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
const { startChoices } = await import('../src/main/choices/start.ts');
const { choicesNow, onChoices } = await import('../src/main/choices/now.ts');
const { KnownAnswer } = await import('../src/main/known-answer.ts');
const { readKnown } = await import('../src/main/choices/stored.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const followers = followersOf(account);

const page: Page = { project: null, isCurrent: () => true };
/** Longer than the app waits before it believes that nobody is signed in. */
const believed = () => new Promise((resolve) => setTimeout(resolve, 700));

async function anApp(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'choices-'));
  const { cookies } = website;
  t.after(async () => {
    followers.quit();
    await signIn(null);
    rmSync(folder, { recursive: true });
  });
  await signIn(null);
  // Nothing here may need the internet, unless a test says so.
  const web = { isOffline: true };
  const start = () =>
    startChoices(
      folder,
      () => web.isOffline,
      () => true
    );
  let table = start();
  const call = (name: string, value: unknown = {}) =>
    table.run(`choices.${name}`, value, () => true, page);
  return {
    ...{ call, folder, web },
    path: join(folder, 'app-preferences.json'),
    table: () => table,
    here: async () => {
      const answer = await call('state');
      assert.ok(answer.ok);
      return (answer.value as ChoicesState).here;
    },
    set: (choice: string, value: unknown) => call('setHere', { choice, value }),
    restart: () => {
      followers.quit();
      table = start();
    },
  };
}

test('without an account a choice counts at once, and after a restart', async (t) => {
  const { here, path, restart, set } = await anApp(t);
  assert.deepEqual(await here(), USUAL_LOCAL);
  // Whoever asked before the app knew who is signed in is told once.
  await believed();
  let told = 0;
  t.after(onChoices(() => void (told += 1)));
  assert.deepEqual(await choicesNow(), USUAL_LOCAL);
  assert.equal(existsSync(path), false);

  const chosen = { ...USUAL_LOCAL, 'tasks.sendKey': 'cmd-enter' };
  const answer = await set('tasks.sendKey', 'cmd-enter');
  assert.deepEqual(answer, { ok: true, value: chosen });
  assert.deepEqual(await choicesNow(), chosen);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told, 1);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // Only what was chosen, so nothing else is held to what is usual today.
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    'tasks.sendKey': 'cmd-enter',
  });
  restart();
  assert.deepEqual(await here(), chosen);
  assert.deepEqual(await choicesNow(), chosen);
});

test('nothing but what this Mac can follow itself is taken', async (t) => {
  const { here, path, set, table } = await anApp(t);
  for (const [choice, value] of [
    ['tasks.drafts', 'yes'],
    ['calendar.lunar', 'yes'],
    ['tasks.sounds', 'maybe'],
    ['tasks.sounds', false],
    ['__proto__', 'yes'],
    [['tasks.sounds'], 'no'],
    [undefined, 'no'],
  ] as const)
    assert.deepEqual(
      await set(choice as string, value),
      { ok: false, why: 'not-allowed' },
      String(choice)
    );
  // Nor without a click.
  const calls = createOwnCalls([table()], () => true);
  const given = { choice: 'tasks.sounds', value: 'no' };
  const silent = { wasClicked: () => false, page };
  assert.equal((await calls('choices.setHere', given, silent)).ok, false);
  assert.deepEqual(await here(), USUAL_LOCAL);
  assert.equal(existsSync(path), false);
});

test('what only this Mac follows works for everybody, and no account hears of it', async (t) => {
  const { call, here, path, restart, set, web } = await anApp(t);
  const chosen = {
    ...{ 'calendar.firstDay': 'sunday', 'calendar.hours': '12' },
    ...{ 'calendar.view': 'month', 'contacts.order': 'last' },
  };
  const [first, ...others] = Object.entries(chosen);
  assert.ok((await set(...first!)).ok);
  const asked: string[] = [];
  const fetch = async (address: string) => {
    asked.push(address);
    return Response.json({ value: null });
  };
  Object.assign(website, { fetch });
  t.after(() => Reflect.deleteProperty(website, 'fetch'));
  web.isOffline = false;
  await signIn('anna');
  await believed();
  // With an account they still work, and nothing is sent for it.
  for (const one of others) assert.ok((await set(...one)).ok, one[0]);
  assert.equal(asked.join(), '');
  assert.deepEqual(await choicesNow(), { ...USUAL_LOCAL, ...chosen });
  for (const app of ['calendar', 'contacts']) {
    const answer = await call('load', { app });
    assert.ok(answer.ok);
    const { known } = answer.value as { known: object };
    for (const name of Object.keys(chosen)) assert.ok(!(name in known), name);
  }
  assert.equal(asked.length, 4);
  const names = asked.map((address) => address.split('/').at(-1)).sort();
  assert.deepEqual(names, [
    'SHOW_LUNAR_CALENDAR',
    'USERS_DATABASE_DEFAULT_GROUP_MEMBERSHIP',
    'USERS_DATABASE_DEFAULT_LINK_STATUS',
    'USER_FEEDBACK_REQUIRE_ATTENTION_COLOR',
  ]);
  // Nor can a page send one to the account by the other call.
  const wrong = { choice: 'calendar.view', value: 'week' };
  assert.deepEqual(await call('set', wrong), { ok: false, why: 'not-allowed' });
  assert.equal((await set('calendar.hours', '13')).ok, false);
  assert.equal(asked.length, 4);

  for (const person of ['anna', null, 'ben'] as const) {
    await signIn(person);
    restart();
    await believed();
    assert.deepEqual(await here(), { ...USUAL_LOCAL, ...chosen });
    assert.deepEqual(await choicesNow(), { ...USUAL_LOCAL, ...chosen });
  }
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), chosen);
});

test('one that can’t be saved changes nothing', async (t) => {
  const { here, path, set } = await anApp(t);
  await set('tasks.volume', 'soft');
  mkdirSync(`${path}.new`);
  await assert.rejects(async () => set('tasks.volume', 'bold'));
  assert.equal((await here())['tasks.volume'], 'soft');
  assert.equal((await choicesNow())['tasks.volume'], 'soft');
});

test('a damaged file is as none, and a wrong value alone is left out', async (t) => {
  const { here, path, restart } = await anApp(t);
  for (const text of ['{"tasks.sou', '[]', 'null', '7']) {
    writeFileSync(path, text);
    restart();
    assert.deepEqual(await here(), USUAL_LOCAL, text);
  }
  const saved = { 'tasks.sounds': 'loud', 'tasks.volume': 'bold', more: 1 };
  writeFileSync(path, JSON.stringify(saved));
  restart();
  assert.deepEqual(await here(), { ...USUAL_LOCAL, 'tasks.volume': 'bold' });
});

test('what an account never chose is as on this Mac, in Tasks and in Settings', async (t) => {
  const { call, here, restart, set, web } = await anApp(t);
  await set('tasks.sendKey', 'cmd-enter');
  await set('tasks.sounds', 'no');
  const chosen = await choicesNow();
  const stored: Record<string, string> = { TASK_SOUND_EFFECTS_VOLUME: '85' };
  const fetch = async (address: string, init: RequestInit = {}) => {
    const name = address.split('/').at(-1) ?? '';
    if (init.method === 'PUT')
      stored[name] = JSON.parse(String(init.body)).value;
    // The website says both for one that was never chosen.
    const none = name === 'TASK_SOUND_EFFECTS_ENABLED' ? '' : null;
    return Response.json({ value: stored[name] ?? none });
  };
  Object.assign(website, { fetch });
  t.after(() => Reflect.deleteProperty(website, 'fetch'));
  web.isOffline = false;
  await signIn('anna');
  await believed();
  assert.deepEqual(await choicesNow(), chosen);

  const known = async () => {
    const answer = await call('state');
    assert.ok(answer.ok);
    return (answer.value as ChoicesState).known;
  };
  const theirs = { ...chosen, 'tasks.volume': 'bold' };
  // An account knows nothing of what only this Mac follows.
  const ofTasks = Object.entries(theirs).filter(([name]) => !isMacChoice(name));
  const shown = { ...Object.fromEntries(ofTasks), 'tasks.drafts': 'no' };
  const value = { known: shown, failed: [] };
  assert.deepEqual(await call('load', { app: 'tasks' }), { ok: true, value });
  assert.deepEqual(await choicesNow(), theirs);
  assert.deepEqual(await known(), shown);
  restart();
  assert.deepEqual(await choicesNow(), theirs);
  assert.deepEqual(await known(), shown);

  // Chosen in the account it counts, also when it is the usual one.
  const sounds = { choice: 'tasks.sounds', value: 'yes' };
  assert.ok((await call('set', sounds)).ok);
  const louder = { ...theirs, 'tasks.sounds': 'yes' };
  assert.deepEqual(await choicesNow(), louder);
  assert.equal((await known())?.['tasks.sounds'], 'yes');
  assert.ok((await call('load', { app: 'tasks' })).ok);
  restart();
  assert.deepEqual(await choicesNow(), louder);
  assert.equal((await known())?.['tasks.sendKey'], 'cmd-enter');
  assert.deepEqual(await here(), chosen);
});

test('Tasks is told, although it asked while a sign-in was renewed', async (t) => {
  const { folder, restart, set } = await anApp(t);
  await set('tasks.volume', 'soft');
  await signIn('anna');
  new KnownAnswer(join(folder, 'app-choices.json'), readKnown).keep('anna', {
    'tasks.volume': 'bold',
  });
  restart();
  await believed();
  const volume = async () => (await choicesNow())['tasks.volume'];
  assert.equal(await volume(), 'bold');
  let told = 0;
  t.after(onChoices(() => void (told += 1)));
  // The cookie is away for a moment, and just then somebody asks.
  const { cookies } = website;
  const { get } = cookies;
  cookies.get = async () => [];
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  assert.equal(await volume(), 'soft');
  cookies.get = get;
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await believed();
  assert.equal(told, 1);
  assert.equal(await volume(), 'bold');
});

test('an account keeps its own, and this Mac has the same ones afterwards', async (t) => {
  const { folder, here, restart, set } = await anApp(t);
  await set('tasks.sounds', 'no');
  await set('tasks.volume', 'soft');
  const chosen = await choicesNow();

  await signIn('anna');
  new KnownAnswer(join(folder, 'app-choices.json'), readKnown).keep('anna', {
    ...{ 'tasks.volume': 'bold', 'tasks.drafts': 'yes' },
  });
  restart();
  await believed();
  // What the account never said is as on this Mac, and drafts are not for here.
  assert.deepEqual(await choicesNow(), { ...chosen, 'tasks.volume': 'bold' });
  assert.deepEqual(await here(), chosen);
  // With an account its own choice counts, so this one is not offered.
  assert.equal((await set('tasks.volume', 'lively')).ok, false);

  let told = 0;
  t.after(onChoices(() => void (told += 1)));
  await signIn(null);
  await believed();
  assert.ok(told > 0);
  assert.deepEqual(await choicesNow(), chosen);
  assert.deepEqual(await here(), chosen);
});
