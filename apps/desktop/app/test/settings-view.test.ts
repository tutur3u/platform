import { nativeContract } from '../src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { Kind } from '../src/main/pages/view.ts';
import {
  type FakeContents,
  own,
  ownOfSettings,
  seen,
  session,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const asked: { name: string; options: unknown }[] = [];
Object.assign(session, {
  fromPartition(name: string, options: unknown) {
    asked.push({ name, options });
    return name === ownOfSettings.name ? ownOfSettings : own;
  },
});
const { createPagesView } = await import('../src/main/pages/view.ts');
const { SETTINGS } = await import('../src/main/pages/apart.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

/** Written out here, so that a new name in the app has to be added twice. */
const NAMES = [
  'lumenSettings.projects',
  'lumenSettings.datasets',
  'lumenSettings.data',
  'lumenSettings.history',
  'lumenSettings.profile',
  ...['projects.create', 'projects.rename', 'projects.open'],
  ...['projects.delete', 'projects.restore'],
  'lumenData.export',
  'lumenData.exportAll',
  'lumenData.backup',
  'lumenData.addFiles',
  ...['dictation.state', 'dictation.download'],
  ...['dictation.cancel', 'dictation.remove'],
  'memoryPreferences.learning',
  'memoryPreferences.use',
  'skills.list',
  'skills.set',
  'settings.chatDisplay',
  'settings.expandActivity',
  ...['look.state', 'look.icons', 'look.mode', 'look.theme', 'look.textSize'],
  ...[
    'look.icon',
    'look.badge',
    'look.cursor',
    'look.calm',
    'look.edit',
    'look.appRows',
    'look.save',
    'look.remove',
    'look.import',
    'look.language',
    'look.export',
  ],
  'settings.profile',
  'settings.publicProfile',
  ...['settings.factors', 'settings.sessions'],
  ...['settings.plan', 'settings.credits'],
  'settings.startEngine',
  ...['settings.facts', 'settings.close', 'settings.go', 'settings.check'],
  ...['settings.fold', 'settings.keep', 'settings.offline'],
  ...['choices.state', 'choices.load', 'choices.set', 'choices.setHere'],
  ...['settings.updateAuto', 'settings.updateWhen', 'settings.install'],
  ...['settings.channel', 'settings.export'],
  ...['settings.retry', 'settings.accept'],
  ...['appLock', 'changeAppLock', 'lockNow'],
  ...['notices.state', 'notices.load', 'notices.set'],
  ...['labs.state', 'labs.set', 'labs.team', 'labs.setTeam'],
  'miraStage.check',
  ...['models.local', 'models.state', 'models.turnOn', 'models.choose'],
  ...['localModels.state', 'localModels.jobs', 'localModels.load'],
  ...['localModels.unload', 'localModels.download', 'localModels.pause'],
  ...['localModels.forget', 'localModels.delete', 'localModels.start'],
  ...['localModels.openService', 'localModels.assign'],
  'localModels.background',
  ...['val.switch', 'val.accept', 'val.withdraw', 'val.retry'],
  ...['val.keyState', 'val.verify', 'val.enroll', 'val.remove', 'val.list'],
  ...['val.use', 'val.rename', 'keys.check'],
  ...['keys.add', 'keys.replace', 'keys.use', 'keys.rename', 'keys.remove'],
];
const OTHERS = [
  ...['apps.state', 'apps.open', 'apps.pin', 'chat.list', 'chat.send'],
  ...['contacts', 'notes', 'read', 'add', 'remove', 'saveFile', 'signIn'],
];
const refused = { ok: false, why: 'failed' };

/** Both views with the same calls, as `main.ts` makes them. */
function theCalls(answers: () => unknown = () => null) {
  const reached: string[] = [];
  const isOpen = { now: true };
  const calls = createOwnCalls(
    [
      {
        names: [...NAMES, ...OTHERS],
        afterClick: ['settings.go', 'apps.open'],
        asks: ['changeAppLock', 'saveFile'],
        async run(name) {
          reached.push(name);
          return { ok: true, value: await answers() };
        },
      },
    ],
    () => isOpen.now
  );
  return { calls, isOpen, reached };
}

async function aView(
  t: TestContext,
  kind: Kind,
  calls: ReturnType<typeof theCalls>['calls'],
  place = kind === 'settings' ? '/settings/about' : '/apps'
) {
  const now = { lost: 0 };
  const links: string[] = [];
  const view = createPagesView({
    kind,
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: calls,
    leaves: () => true,
    openLink: (url) => links.push(url),
    toOld() {},
    moved() {},
    lost() {
      now.lost += 1;
    },
  });
  t.after(() => view.close());
  const contents = seen.contents.at(-1) as FakeContents;
  const isShown = await view.show(place);
  const ask = (name: string, from: object | null = contents.mainFrame) =>
    contents.ipc.handlers.get('pages:own')?.({ senderFrame: from }, name, null);
  const press = () =>
    contents.emit('before-mouse-event', {}, { type: 'mouseDown' });
  const goTo = (to: string) => {
    contents.mainFrame.url = `${PAGES_ORIGIN}/#${to}`;
    contents.emit('did-navigate-in-page', {}, contents.mainFrame.url, true);
  };
  return { ask, contents, goTo, isShown, links, now, press, view };
}

test('Settings reaches exactly the names that are written out for it', async (t) => {
  assert.deepEqual([...SETTINGS].sort(), [...NAMES].sort());
  const { calls, reached } = theCalls();
  const settings = await aView(t, 'settings', calls, '/settings/models');
  for (const name of [...NAMES, ...OTHERS]) {
    settings.press();
    const answer = await settings.ask(name);
    const mine = NAMES.includes(name);
    assert.deepEqual(answer, mine ? { ok: true, value: null } : refused, name);
  }
  assert.deepEqual(reached, NAMES);
});

test('models are looked for only from the page Models', async (t) => {
  const { calls, reached } = theCalls();
  const settings = await aView(t, 'settings', calls);
  for (const to of [
    '/settings/about',
    '/settings/api-keys',
    '/settings/modelsx',
  ]) {
    settings.goTo(to);
    settings.press();
    assert.deepEqual(await settings.ask('models.state'), refused, to);
  }
  settings.goTo('/settings/models');
  assert.deepEqual(await settings.ask('models.state'), {
    ok: true,
    value: null,
  });
  assert.deepEqual(reached, ['models.state']);
});

test('the apps reach none of them, except how to draw', async (t) => {
  const { calls, reached } = theCalls();
  const apps = await aView(t, 'apps', calls);
  const theirs = OTHERS.filter((name) => !['contacts', 'notes'].includes(name));
  for (const name of [...NAMES, ...OTHERS]) {
    apps.press();
    const answer = await apps.ask(name);
    // Each has a document of its own, so this one gets none of them.
    const mine = name === 'look.state' || theirs.includes(name);
    assert.deepEqual(answer, mine ? { ok: true, value: null } : refused, name);
  }
  // Tasks has a page of its own, and only that page asks for them.
  apps.press();
  assert.deepEqual(await apps.ask('tasks'), refused);
  assert.deepEqual(reached, ['look.state', ...theirs]);
});

test('Settings has no way to the engine of Lumen', async (t) => {
  const { calls } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  assert.equal(settings.contents.ipc.handlers.has('pages:call'), false);
  assert.equal(settings.contents.ipc.listenerCount('pages:stop'), 0);
  assert.equal(apps.contents.ipc.handlers.has('pages:call'), true);
});

test('each view answers only at its own addresses', async (t) => {
  const { calls, reached } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  // The apps go on, but have nothing to ask at the address of Settings.
  for (const to of ['/settings', '/settings/privacy', '/settings?a=1']) {
    apps.goTo(to);
    assert.deepEqual(await apps.ask('look.state'), refused, to);
    assert.deepEqual(await apps.ask('settings.facts'), refused, to);
  }
  apps.goTo('/tools');
  assert.deepEqual(await apps.ask('look.state'), { ok: true, value: null });
  assert.deepEqual(reached, ['look.state']);
  // Before it even says that it moved, the address counts.
  settings.contents.mainFrame.url = `${PAGES_ORIGIN}/#/notes`;
  assert.deepEqual(await settings.ask('settings.facts'), refused);
  // Once it has left, it ends, and coming back doesn't help.
  settings.goTo('/settingsx');
  assert.equal(settings.now.lost, 1);
  settings.goTo('/settings/about');
  assert.deepEqual(await settings.ask('settings.facts'), refused);
  assert.deepEqual(reached, ['look.state']);
});

test('neither view loads a place of the other', async (t) => {
  const { calls } = theCalls();
  assert.equal((await aView(t, 'settings', calls, '/notes')).isShown, false);
  assert.equal((await aView(t, 'apps', calls, '/settings')).isShown, false);
});

test('a third view and a closed one get nothing', async (t) => {
  const { calls, reached } = theCalls();
  const first = await aView(t, 'settings', calls);
  const second = await aView(t, 'settings', calls);
  assert.deepEqual(await first.ask('settings.facts'), refused);
  assert.deepEqual(reached, []);
  await second.ask('settings.facts');
  assert.deepEqual(reached, ['settings.facts']);
  // The frame of one view gets nothing through the other.
  const apps = await aView(t, 'apps', calls);
  const { mainFrame } = apps.contents;
  assert.deepEqual(await second.ask('settings.facts', mainFrame), refused);
  const frame = second.contents.mainFrame;
  await second.view.close();
  assert.deepEqual(await second.ask('settings.facts', frame), refused);
  assert.deepEqual(reached, ['settings.facts']);
});

test('Settings keeps nothing, in a session that the apps never use', async (t) => {
  const { calls } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  assert.equal(settings.contents.preferences.session, ownOfSettings);
  assert.equal(apps.contents.preferences.session, own);
  // Without this word at the start, Electron keeps it in memory only.
  assert.ok(!ownOfSettings.name.startsWith('persist:'));
  assert.ok(
    asked.every(
      ({ options }) => (options as { cache: boolean }).cache === false
    )
  );
  const { cleared } = ownOfSettings;
  await settings.view.close();
  assert.equal(ownOfSettings.cleared, cleared + 1);
});

test('a request counts only in the session of the view that asks', async (t) => {
  const { calls } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  const isLetThrough = (
    where: typeof own,
    { contents }: typeof settings,
    details: object
  ) => {
    let answer: { cancel?: boolean } = {};
    where.webRequest.ask?.(
      { webContentsId: contents.id, frame: contents.mainFrame, ...details },
      (said) => {
        answer = said;
      }
    );
    return answer.cancel === false;
  };
  const page = { url: `${PAGES_ORIGIN}/`, resourceType: 'mainFrame' };
  const script = { url: `${PAGES_ORIGIN}/app.js`, resourceType: 'script' };
  for (const what of [page, script]) {
    assert.ok(isLetThrough(ownOfSettings, settings, what));
    assert.ok(isLetThrough(own, apps, what));
    assert.ok(!isLetThrough(ownOfSettings, apps, what));
    assert.ok(!isLetThrough(own, settings, what));
  }
  const website = { url: 'https://tuturuuu.com/', resourceType: 'mainFrame' };
  const data = { url: `${PAGES_ORIGIN}/x`, resourceType: 'xhr' };
  for (const what of [website, data])
    assert.ok(!isLetThrough(ownOfSettings, settings, what));
});

test('copying is allowed to the view that owns the session, while it is open', async (t) => {
  t.after(() => setLocked(false));
  const { calls } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  const mayCopy = (where: typeof own, { contents }: typeof settings) => {
    let answer = false;
    const decide = where.allows.request as unknown as (
      who: FakeContents,
      name: string,
      reply: (yes: boolean) => void,
      details: object
    ) => void;
    const details = { isMainFrame: true, requestingUrl: `${PAGES_ORIGIN}/` };
    const reply = (yes: boolean) => {
      answer = yes;
    };
    decide(contents, 'clipboard-sanitized-write', reply, details);
    return answer;
  };
  assert.ok(mayCopy(ownOfSettings, settings));
  assert.ok(mayCopy(own, apps));
  assert.ok(!mayCopy(ownOfSettings, apps));
  assert.ok(!mayCopy(own, settings));
  setLocked(true);
  assert.ok(!mayCopy(ownOfSettings, settings));
});

test('behind Settings the page may save, but no click there counts', async (t) => {
  const { calls, reached } = theCalls();
  const apps = await aView(t, 'apps', calls);
  // Pressed just before Settings opened, and while it is open.
  apps.press();
  apps.view.setBehind(true);
  apps.press();
  const enter = { type: 'keyDown', key: 'Enter' };
  apps.contents.emit('before-input-event', {}, enter);
  assert.deepEqual(await apps.ask('apps.open'), refused);
  assert.deepEqual(await apps.ask('saveFile'), refused);
  assert.deepEqual(await apps.ask('add'), { ok: true, value: null });
  // None of them counts afterwards either.
  apps.view.setBehind(false);
  assert.deepEqual(await apps.ask('apps.open'), refused);
  assert.deepEqual(reached, ['add']);
  apps.press();
  assert.deepEqual(await apps.ask('apps.open'), { ok: true, value: null });
});

test('no link opens from a page behind Settings', async (t) => {
  const { calls } = theCalls();
  const { contents, links, press, view } = await aView(t, 'apps', calls);
  const open = contents.newWindow as (asked: { url: string }) => unknown;
  const url = 'https://example.com/';
  const enter = { type: 'keyDown', key: 'Enter' };
  view.setBehind(true);
  press();
  open({ url });
  contents.emit('before-input-event', {}, enter);
  open({ url });
  assert.deepEqual(links, []);
  view.setBehind(false);
  press();
  open({ url });
  contents.emit('before-input-event', {}, enter);
  open({ url });
  assert.deepEqual(links, [url, url]);
});

test('what Settings asked before a lock says nothing after it', async (t) => {
  t.after(() => setLocked(false));
  let done = () => {};
  const { calls, isOpen } = theCalls(
    () =>
      new Promise((resolve) => {
        done = () => resolve('secret');
      })
  );
  const settings = await aView(t, 'settings', calls);
  // The box of macOS is open.
  const answer = settings.ask('changeAppLock');
  setLocked(true);
  isOpen.now = false;
  assert.deepEqual(await settings.ask('appLock'), refused);
  // Somebody has unlocked it before the answer came.
  setLocked(false);
  isOpen.now = true;
  done();
  assert.deepEqual(await answer, { ok: false, why: 'unknown' });
});

test('one view that asks without end doesn’t silence the other', async (t) => {
  const { calls } = theCalls();
  const settings = await aView(t, 'settings', calls);
  const apps = await aView(t, 'apps', calls);
  for (let count = 0; count < 300; count += 1) await apps.ask('tasks');
  assert.deepEqual(await apps.ask('tasks'), refused);
  assert.deepEqual(await settings.ask('appLock'), { ok: true, value: null });
});

test('Lumen Settings keeps one project until clear, lock or document replacement', async (t) => {
  t.after(() => setLocked(false));
  const projects = new WeakMap<object, string>();
  let preferred = 'one';
  let current = () => false;
  const settings = await aView(
    t,
    'settings',
    async (_name, _value, { page }) => {
      current = page.isCurrent;
      const project = projects.get(page) ?? preferred;
      projects.set(page, project);
      return { ok: true, value: project };
    }
  );
  const read = async (expected: string) => {
    assert.deepEqual(await settings.ask('lumenSettings.profile'), {
      ok: true,
      value: expected,
    });
    assert.ok(current());
  };
  await read('one');
  preferred = 'two';
  settings.goTo('/settings/history');
  // A click works on the project that is shown.
  const calls = ['export', 'exportAll', 'backup', 'addFiles'];
  for (const name of [
    'lumenSettings.history',
    ...calls.map((call) => `lumenData.${call}`),
  ])
    assert.deepEqual(
      await settings.ask(name),
      { ok: true, value: 'one' },
      name
    );
  settings.view.send('pages:clear', 'account');
  assert.equal(current(), false);
  await read('two');
  preferred = 'three';
  setLocked(true);
  setLocked(false);
  assert.equal(current(), false);
  await read('three');
  preferred = 'four';
  settings.contents.emit('did-navigate', {}, settings.contents.mainFrame.url);
  assert.equal(current(), false);
  await read('four');
});

test('Settings asks the account only for somebody who is signed in for certain, and never offline', async () => {
  const { hasNoProfile } = await import('../src/main/settings/profile.ts');
  const apps = (signedIn: boolean | null, offline = false) => ({
    isSignedIn: () => signedIn,
    isOffline: () => offline,
  });
  assert.equal(hasNoProfile(apps(true), 'anna'), false);
  for (const signedIn of [false, null])
    assert.equal(hasNoProfile(apps(signedIn), 'anna'), true);
  assert.equal(hasNoProfile(apps(true, true), 'anna'), true);
  for (const nobody of [null, undefined])
    assert.equal(hasNoProfile(apps(true), nobody), true);
  assert.equal(hasNoProfile(undefined, 'anna'), true);
});

test('Settings profile returns only the current name and email, never a late answer', async () => {
  const { profileTable } = await import('../src/main/settings/profile.ts');
  let person = 'anna';
  let offline = false;
  let requests = 0;
  let change = () => {};
  const table = profileTable({
    person: async () => ({ person, session: 'fake' }),
    isOffline: () => offline,
    webFor: (who, _current, renew) => ({
      async fetch(input, init) {
        assert.equal(renew, false);
        assert.equal(init?.method, 'GET');
        assert.equal(
          new URL(String(input)).pathname,
          '/api/v1/users/me/profile'
        );
        requests++;
        change();
        return Response.json({
          id: who,
          display_name: 'Anna',
          email: 'a@example.invalid',
          bio: 'private',
        });
      },
    }),
  });
  const ask = (value: unknown = {}) =>
    table.run('settings.profile', value, () => true, {
      project: null,
      isCurrent: () => true,
    });
  assert.deepEqual(await ask(), {
    ok: true,
    value: { name: 'Anna', email: 'a@example.invalid' },
  });
  assert.deepEqual(
    await table.run('settings.publicProfile', {}, () => true, {
      project: null,
      isCurrent: () => true,
    }),
    {
      ok: true,
      value: { name: 'Anna', handle: '', bio: 'private', picture: '' },
    }
  );
  requests -= 1;
  assert.equal((await ask({ person: 'ben' })).ok, false);
  offline = true;
  assert.equal((await ask()).ok, false);
  assert.equal(requests, 1);
  offline = false;
  change = () => {
    person = 'ben';
  };
  assert.equal((await ask()).ok, false);
  change = () => {
    setLocked(true);
    setLocked(false);
  };
  assert.equal((await ask()).ok, false);
  assert.equal(requests, 3);
});

test('Settings carries the skill ticket across IPC calls only until the next clear or lock', async (t) => {
  const { skillsTable } = await import('../src/main/skills/table.ts');
  const engine = {
    origin: 'http://localhost',
    secret: 'synthetic',
    contract: nativeContract,
  };
  let writes = 0;
  let notices = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: unknown, init?: RequestInit) => {
      if (init?.method === 'PUT') writes++;
      return Response.json({
        revision: (writes ? 'b' : 'a').repeat(32),
        builtinOff: writes ? ['meeting'] : [],
      });
    }
  );
  const skills = skillsTable(
    {
      engine: () => engine,
      isOpen: () => true,
      turn: () => () => true,
      start: async () => assert.fail('unexpected start'),
      project: async () => 'one',
      maySend: async () => true,
    },
    () => {
      notices++;
    }
  );
  const settings = await aView(
    t,
    'settings',
    createOwnCalls([skills], () => true),
    '/settings/skills'
  );
  const { contents } = settings;
  const ask = (name: string, value: object) =>
    contents.ipc.handlers.get('pages:own')!(
      { senderFrame: contents.mainFrame },
      name,
      value
    ) as Promise<{ ok: boolean; value: { ticket: string; off: string[] } }>;
  const list = async () => {
    const result = await ask('skills.list', {});
    assert.ok(result.ok);
    return result.value.ticket;
  };
  const save = (ticket: string) => {
    settings.press();
    return ask('skills.set', { ticket, skill: 'meeting', enabled: false });
  };
  const first = await list();
  settings.view.send('pages:clear', 'account');
  assert.deepEqual(await save(first), refused);
  const second = await list();
  setLocked(true);
  setLocked(false);
  assert.deepEqual(await save(second), refused);
  const saved = await save(await list());
  assert.ok(saved.ok);
  assert.deepEqual(saved.value.off, ['meeting']);
  assert.deepEqual((await ask('skills.list', {})).value.off, ['meeting']);
  assert.equal(writes, 1);
  assert.equal(notices, 1);
});

test('only local Settings routes may request the engine', async (t) => {
  const { calls, reached } = theCalls();
  const settings = await aView(t, 'settings', calls);
  for (const part of ['about', 'chat-display', 'models-extra', 'shortcuts']) {
    settings.goTo('/settings/' + part);
    assert.deepEqual(await settings.ask('settings.startEngine'), refused);
  }
  assert.deepEqual(reached, []);
  // Read the pages from their own source, so a new one can't be left out.
  const folder = new URL('../pages/src/ui/app/settings/', import.meta.url);
  const source = (file: string) => readFileSync(new URL(file, folder), 'utf8');
  const users = readdirSync(folder).filter((file) =>
    source(file).includes('<LocalSection')
  );
  assert.deepEqual(users.sort(), [
    'api-keys.tsx',
    'built-pages.tsx',
    'models.tsx',
  ]);
  const built = [
    ...source('built-pages.tsx').matchAll(/id === '([a-z-]+)' \|\|/g),
  ];
  const last = /id === 'lumen-memory'\n/.test(source('built-pages.tsx'));
  assert.ok(built.length >= 7 && last);
  for (const part of [
    'models',
    'api-keys',
    'lumen-memory',
    ...built.map((found) => found[1]),
  ]) {
    settings.goTo('/settings/' + part);
    assert.deepEqual(await settings.ask('settings.startEngine'), {
      ok: true,
      value: null,
    });
  }
});
