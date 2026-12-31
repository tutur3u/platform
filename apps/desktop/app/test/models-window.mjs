// Usage: electron test/models-window.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up:
// no engine, no key, and the folder of the app is thrown away. Somebody picks a
// model in a chat, types, chooses another first model in Settings and comes
// back. It writes pictures into OUT. MODELS_LANGUAGE=vi does it in Vietnamese.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow } from 'electron';
import { ChatModel } from '../dist/main/ai-models/chat-model.js';
import { KeptText } from '../dist/main/chat/kept-text.js';
import { withPreferred } from '../dist/main/chat/preferred.js';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createOwnPages } from '../dist/main/pages/own-pages.js';
import { createSettingsPages } from '../dist/main/pages/settings-pages.js';
import { SideLists } from '../dist/main/side/lists.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';

const out = process.argv.at(-1);
const root = mkdtempSync(join(tmpdir(), 'models-window-'));
app.setPath('userData', join(root, 'app'));
app.enableSandbox();
// The language of a page is fixed when the app starts.
const LANGUAGE = process.env.MODELS_LANGUAGE === 'vi' ? 'vi' : 'en';
app.commandLine.appendSwitch('lang', LANGUAGE);
const ONE_MODEL = {
  en: 'this version of the app offers only one model',
  vi: 'phiên bản này của ứng dụng chỉ có một mô hình',
}[LANGUAGE];
registerOwnScheme();
app.on('window-all-closed', () => {});
const stop = setTimeout(() => {
  console.log('RED too slow');
  app.exit(1);
}, 60_000);

async function until(probe, what, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}

const CHAT = '00000001-1111-4111-8111-111111111111';
const model = (provider, label, name, place) => ({
  ...{ provider, label, model: name, name, place },
});
const LARGE = model('google', 'Google', 'large-3', 'cloud');
const SMALL = model('ollama', 'Ollama', 'small-1', 'device');
const OTHER = model('openai', 'OpenAI', 'other-2', 'cloud');
const MODELS = [LARGE, SMALL, OTHER];
const nameOf = ({ provider, model }) => ({ provider, model });

const chosen = new ChatModel(join(root, 'chat-model.json'));
chosen.choose(nameOf(LARGE));
const kept = new KeptText({ person: () => 'anna', isOpen: () => true });
const PROJECT = '00000090-1111-4111-8111-111111111111';
/** How often each call came. */
const count = {};
const chat = {
  ...{ id: CHAT, title: 'Paper for lanterns', pinned: false, createdAt: 1 },
  ...{ ...nameOf(LARGE), updatedAt: Date.now() },
};
const ANSWERS = {
  'chat.chats': () => [chat],
  'chat.chat': () => ({
    thread: { ...chat, reads: { kind: 'all' } },
    ...{ turns: [], seen: 'a' },
  }),
  'chat.preferred': () => chosen.chosen,
  'chat.models': () =>
    withPreferred(
      {
        ...{ models: MODELS, more: [], usual: null },
        search: { place: 'device', who: null },
      },
      chosen.chosen
    ),
  'chat.running': () => [],
  'chat.unsent': async ({ chat }) => ({
    ...(await kept.read(PROJECT, chat)),
    since: 0,
  }),
  'chat.keepUnsent': ({ chat, text, whose }) =>
    kept.keep(whose, PROJECT, chat, text),
  'chat.seenAnswer': () => null,
  'models.local': () => ({
    isOff: false,
    models: [],
    more: [],
    chat: chosen.chosen,
    jobs: { ask: null, suggest: null, connect: null },
    background: false,
    isPaused: true,
    keys: 'keychain',
    providers: [],
    discoveryPending: true,
  }),
  'models.state': () => ({
    ...{ isOff: false, models: MODELS, more: [], chat: chosen.chosen },
    jobs: { ask: SMALL, suggest: SMALL, connect: null },
    ...{ background: false, isPaused: true, keys: 'keychain', providers: [] },
  }),
};

async function all() {
  const openLink = () => {};
  let news = () => {};
  const calls = createOwnCalls(
    [
      {
        names: [...Object.keys(ANSWERS), 'models.choose'],
        // The rules of the app: see ai-models/table.ts.
        afterClick: ['models.choose'],
        foregroundSettings: ['models.state'],
        async run(name, value) {
          count[name] = (count[name] ?? 0) + 1;
          if (name === 'models.choose') {
            chosen.choose(value.chosen);
            // As in the app: every page hears that something changed.
            news();
            return { ok: true, value: { value: null } };
          }
          return {
            ok: true,
            value: { value: await ANSWERS[name](value ?? {}) },
          };
        },
      },
      {
        names: ['settings.startEngine'],
        foregroundSettings: ['settings.startEngine'],
        run: () => ({ ok: true, value: true }),
      },
      {
        names: ['settings.facts', 'settings.close', 'appLock'],
        run: (name) => ({
          ok: true,
          value:
            name === 'settings.facts'
              ? {
                  ...{ name: 'Tuturuuu', version: '1.0.1', channel: 'canary' },
                  ...{
                    build: 15,
                    commit: 'a'.repeat(40),
                    updates: {
                      update: null,
                      channels: {
                        current: 'canary',
                        choices: ['stable', 'nightly', 'canary'],
                        ready: [],
                        canOpen: false,
                        opening: null,
                      },
                    },
                  },
                  ...{ time: '2026-12-26T11:00:00Z', engine: '0.7.0' },
                  ...{ system: 'macOS', signedIn: false, apps: ['chat'] },
                  ...{
                    hasLumen: false,
                    hasEngine: true,
                    engineRunning: true,
                    models: true,
                  },
                }
              : null,
        }),
      },
    ],
    () => true
  );
  const window = new BaseWindow({ width: 1280, height: 860, show: true });
  const whole = { x: 0, y: 0, width: 1280, height: 860 };
  window.setContentSize(1280, 860);
  const pages = createOwnPages({
    ...{ apps: ['chat'], colour: '#fffbfa', calls, openLink },
    ...{ leaves: () => false, closes: async () => false, changed() {} },
    side: new SideLists(),
  });
  const settings = createSettingsPages({
    ...{ calls, openLink, changed() {}, opened() {} },
  });
  news = () => {
    pages.changed();
    settings.changed();
  };
  void pages.open();
  window.contentView.addChildView(pages.view);
  pages.view.setBounds(whole);
  pages.setShown(true);
  await until(() => pages.state === 'open', 'Chat');

  const at = (contents) => {
    const run = (code) => contents.executeJavaScript(code);
    const find = (selector) =>
      `document.querySelector(${JSON.stringify(selector)})`;
    return {
      run,
      has: (selector) =>
        until(() => run(`${find(selector)} !== null`), selector),
      /** A real click in the middle of it. The menus open on nothing less. */
      async click(code) {
        const place = await run(`(() => {
          const one = ${code};
          one.scrollIntoView({ block: 'nearest' });
          const { x, y, width, height } = one.getBoundingClientRect();
          return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
        })()`);
        contents.focus();
        contents.sendInputEvent({ type: 'mouseMove', ...place });
        for (const type of ['mouseDown', 'mouseUp'])
          contents.sendInputEvent({
            ...{ type, ...place, button: 'left', clickCount: 1 },
          });
      },
      async picture(name) {
        await sleep(500);
        const image = await contents.capturePage();
        writeFileSync(join(out, `${name}.png`), image.toPNG());
      },
    };
  };
  const page = at(pages.view.webContents);
  const shown = () => page.run(`document.querySelector('.chat-model')?.title`);
  const field = () => page.run(`document.querySelector('textarea')?.value`);
  const shows = (one) =>
    until(async () => (await shown()) === one.model, `${one.model} in Chat`);

  // Without this, the end of the test would prove nothing.
  pages.go('/chat');
  await page.has('textarea');
  assert.equal(count['chat.models'] ?? 0, 0);
  await shows(LARGE);
  assert.equal(count['chat.models'] ?? 0, 0);
  console.log('ok    a new chat begins with the first choice');

  pages.go(`/chat/${CHAT}`);
  await until(
    async () => (await page.run('location.hash')).endsWith(CHAT),
    'the chat'
  );
  await page.has('.chat-model');
  await shows(LARGE);
  await page.click(`document.querySelector('.chat-model')`);
  await page.has('[id="chat-models-device-ollama"]');
  await page.click(
    `document.querySelector('[aria-labelledby="chat-models-device-ollama"] button')`
  );
  await shows(SMALL);
  await page.click(`document.querySelector('textarea')`);
  await pages.view.webContents.insertText('Unsent about lanterns');
  await until(
    async () => (await field()) === 'Unsent about lanterns',
    'the text'
  );
  // An element can't leave the page, so this hands over nothing.
  await page.run(
    `void (window.sameField = document.querySelector('textarea'))`
  );
  await page.picture('chat-before');

  settings.open('/settings/models');
  await until(() => settings.view, 'Settings');
  window.contentView.addChildView(settings.view);
  settings.view.setBounds(whole);
  pages.setShown(false);
  const over = at(settings.view.webContents);
  const list = '#models-chat [role="combobox"]';
  // Opened at once here, without a click: the check has to start by itself.
  await over.has(list);
  assert.equal(count['models.state'], 1);
  await over.picture('settings-before');
  const words = await over.run(
    `document.querySelector('#models-chat').textContent`
  );
  assert.ok(words.includes(ONE_MODEL), words);
  console.log('ok    Settings says where a service has only one model');
  const option = `[...document.querySelectorAll('[role="option"]')].find((one) => one.textContent.includes('${OTHER.model}'))`;
  await over.click(`document.querySelector('${list}')`);
  await until(() => over.run(`Boolean(${option})`), 'the list of models');
  await sleep(300);
  await over.click(option);
  await until(() => count['models.choose'] === 1, 'the choice');
  assert.deepEqual(chosen.chosen, nameOf(OTHER));
  await until(
    () =>
      over.run(
        `document.querySelector('${list}')?.textContent.includes('${OTHER.model}')`
      ),
    'the choice in Settings'
  );
  assert.equal(count['models.state'], 2);
  assert.equal(
    await over.run(`document.querySelector('[role="alert"]')`),
    null
  );
  await over.picture('settings-after');
  console.log('ok    Settings keeps the new first choice');

  window.contentView.removeChildView(settings.view);
  settings.close();
  pages.setShown(true);
  pages.focus();
  await sleep(1_000);
  assert.equal(await shown(), SMALL.model);
  assert.equal(await field(), 'Unsent about lanterns');
  assert.equal(
    await page.run(`window.sameField === document.querySelector('textarea')`),
    true
  );
  await page.picture('chat-after');
  console.log('ok    the open chat keeps its own model and the unsent text');

  // Asking for the open app again keeps the chat, so this is the sidebar's button.
  await until(() => pages.side.now?.list?.create, 'the list for the sidebar');
  assert.ok(pages.side.did(pages.side.now.number, { is: 'do', action: 'new' }));
  await until(
    async () => (await page.run('location.hash')) === '#/chat',
    'a new chat'
  );
  await shows(OTHER);
  assert.equal(count['chat.models'], 1);
  assert.equal(await field(), '');
  await page.picture('chat-new');
  console.log('ok    a new chat begins with the new first choice');

  clearTimeout(stop);
  await pages.close();
  window.destroy();
  rmSync(root, { recursive: true, force: true });
  console.log(`asked for models ${count['chat.models']} times`);
  console.log('RESULT GREEN');
  app.exit(0);
}
// Electron is ready only after this file has loaded, so nothing here waits for it.
app
  .whenReady()
  .then(all)
  .catch((error) => {
    console.log(`RED   ${error.stack}`);
    console.log('RESULT RED');
    app.exit(1);
  });
