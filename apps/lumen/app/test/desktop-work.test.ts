// Background work in the desktop app: it needs the app's word, the person's yes there, and ends when either is gone.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { checkout, readInstance } from '../src/cli-instance';
import { WorkTurn, workTurnRoute } from '../src/mind/desktop-work';
import { tokenPath } from '../src/paths';
import { dispatch } from '../src/server/router';
import { ProjectKeys } from '../src/shared/keys';
import { memoryKeychain, temporaryHome } from './helpers';
import { serviceOrigin, serviceURL } from './service-endpoint';
import { end, START, until } from './start-helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); });
afterEach(() => { data.cleanup(); files.cleanup(); });
const open = (options: AppOptions = {}) => openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', ...options });

/** A library of a separate Lumen that worked by itself, with one file that nobody has read yet. */
async function older() {
  const app = open();
  await dispatch(app.routes, new Request('http://lumen.test/api/mind/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: [files.home] }) }));
  await app.mind.run(true);
  app.mind.configure({ running: true });
  for (const [key, value] of [['mind.ai', 'true'], ['default.ask.provider', 'ollama'], ['default.ask.model', 'small:latest']] as const) app.store.setSetting(key, value);
  expect(app.mind.settings()).toMatchObject({ running: true, ai: true });
  app.close();
  writeFileSync(join(files.home, 'plan.md'), 'The harbour bridge opens in spring.');
}
const desktop = (turn: WorkTurn) => open({ autopilot: true, pauseBackground: true, workTurn: turn, localFetch: async () => new Response('{}', { status: 500 }) });
/** The library is made with the first file that is read. */
const read = (app: ReturnType<typeof openApp>) => app.store.listCollections().some(({ id }) => id === 'mind-library') ? app.store.listRecords('mind-library').records.length : 0;

test('an older yes starts nothing, and work needs the yes given here and the word of the app', async () => {
  await older();
  const turn = new WorkTurn();
  let app = desktop(turn);
  try {
    turn.allow(60);
    expect(app.mind.settings()).toMatchObject({ running: false, ai: false });
    await app.mind.run(true);
    app.mind.soon('any');
    await app.mind.run();
    expect(read(app)).toBe(0);
    expect(app.mind.readers()).toEqual([]);

    turn.allow(0);
    app.mind.configure({ running: true });
    await app.mind.run(true);
    expect(read(app)).toBe(0);
    turn.allow(60);
    await app.mind.run(true);
    expect(read(app)).toBe(1);
    // The yes to reading files is none to models.
    expect(app.mind.settings().ai).toBe(false);
    app.close();

    app = desktop(turn);
    expect(app.mind.settings()).toMatchObject({ running: true, ai: false });
    app.mind.configure({ running: false });
    writeFileSync(join(files.home, 'second.md'), 'A second plan.');
    await app.mind.run(true);
    expect(read(app)).toBe(1);
  } finally { app.close(); turn.allow(0); }
});

test('a yes to models brings no older one to chats or questions, and off takes it back', async () => {
  await older();
  const app = desktop(new WorkTurn());
  try {
    app.store.setSetting('facts.chats', '1');
    app.mind.configure({ ai: true });
    expect(app.mind.settings()).toMatchObject({ ai: true, aiChats: false, aiQuestions: false });
    // One for answers and one for connections, here the same.
    expect(new Set(app.mind.readers().map(({ model, place }) => `${model} ${place}`))).toEqual(new Set(['small:latest device']));
    // Another provider, on the internet, was not part of the yes.
    app.store.setSetting('default.ask.provider', 'openai');
    app.store.setSetting('default.ask.model', 'some-model');
    expect(app.mind.mayRead({ provider: 'openai', place: 'cloud' })).toBe(false);
    app.mind.configure({ ai: false });
    expect(app.mind.settings().ai).toBe(false);
    expect(app.mind.readers()).toEqual([]);
  } finally { app.close(); }
});

test('what is under way ends with the turn, and also when the app says nothing more', async () => {
  await older();
  const turn = new WorkTurn();
  const app = desktop(turn);
  try {
    turn.allow(60);
    const first = app.mind.whileAllowed;
    turn.allow(60);
    expect(first.aborted).toBe(false);
    turn.allow(0);
    expect(first.aborted).toBe(true);
    turn.allow(1);
    const second = app.mind.whileAllowed;
    expect(second.aborted).toBe(false);
    await Bun.sleep(1_200);
    expect([turn.open, second.aborted]).toEqual([false, true]);
  } finally { app.close(); }
});

test('no key is read for background work outside a turn', async () => {
  const app = open();
  try {
    const turn = new WorkTurn();
    const keys = new ProjectKeys(app.store, app.secrets, undefined, () => !turn.open);
    await expect(keys.get('openai', 'background')).rejects.toMatchObject({ code: 'background_paused' });
    expect(keys.isCurrent('openai', 'x', 'background')).toBe(false);
    turn.allow(5);
    expect(await keys.get('openai', 'background').catch((error) => error.code)).not.toBe('background_paused');
    turn.allow(0);
  } finally { app.close(); }
});

test('the app can only say for how long, and not for longer than two minutes', async () => {
  const turn = new WorkTurn();
  const say = (body: object) => dispatch([workTurnRoute(turn)], new Request('http://lumen.test/api/desktop/work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  for (const body of [{}, { seconds: '5' }, { seconds: -1 }, { seconds: 1.5 }, { seconds: 121 }, { seconds: 5, always: true }]) {
    await expect(say(body)).rejects.toMatchObject({ code: 'invalid_request' });
    expect(turn.open).toBe(false);
  }
  expect(await say({ seconds: 120 })).toEqual({ open: true });
  expect(await say({ seconds: 0 })).toEqual({ open: false });
});

test('the service works by itself only after the exact start value', async () => {
  for (const [value, background] of [[undefined, false], ['yes', false], ['1', true]] as const) {
    const { home, cleanup } = temporaryHome();
    const folder = join(realpathSync(home), 'data');
    mkdirSync(folder, { mode: 0o700 });
    const { LUMEN_BACKGROUND: _, ...rest } = process.env;
    const child = Bun.spawn([process.execPath, '--define', 'LUMEN_STANDALONE:true', join(import.meta.dir, 'fixtures', 'offline-service.ts'), 'start', '--port', '0', '--no-open'], {
      cwd: checkout, env: { ...rest, LUMEN_HOME: folder, LUMEN_KEYCHAIN: 'off', ...(value && { LUMEN_BACKGROUND: value }) }, stdio: ['ignore', 'ignore', 'pipe'],
    });
    try {
      expect(await until(() => readInstance(folder)?.pid === child.pid, START)).toBeTruthy();
      const address = serviceOrigin(readInstance(folder)?.port);
      const ask = (method: string, path: string, body?: object) => fetch(serviceURL(address, `/api/${path}`), {
        method, redirect: 'error', headers: { 'x-lumen-token': readFileSync(tokenPath(folder), 'utf8').trim(), 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }),
      });
      expect(await (await ask('GET', 'meta')).json()).toMatchObject({ background, features: ['keys', 'offline-switch'] });
      expect((await ask('POST', 'desktop/work', { seconds: 30 })).status).toBe(background ? 200 : 404);
      expect((await ask('PUT', 'mind/settings', { running: true })).status).toBe(background ? 200 : 404);
      expect(await (await ask('GET', 'mind/status')).json()).toMatchObject({ settings: { ai: false } });
    } finally { await end(child); cleanup(); }
  }
});
