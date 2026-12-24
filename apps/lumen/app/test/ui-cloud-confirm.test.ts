import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { openApp } from '../src/app';
import type { IndexStatus } from '../src/embeddings/types';
import { sessionLink } from '../src/desktop/open';
import { START_SKIPPED } from '../src/guide/start';
import { buildAssets } from '../src/server/assets';
import { dispatch } from '../src/server/router';
import { startServer } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { setSettings } from '../src/settings';
import { fakeGoogle, vectorsFor } from './fake-google';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

/** Only a real browser moves the focus between two events of one key press, which is what this is about. */
const CHROME = process.env.SMOKE_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROW = '#guide-embeddings';
const LIST = `document.querySelector('${ROW} .model-panel [role=combobox]')`;
const GOOGLE = `[...document.querySelectorAll('[role=option]')].find((item) => item.textContent.includes('Google Gemini'))`;
const DIALOG = `document.querySelector('[role=alertdialog]')`;
const SEND = `[...document.querySelectorAll('[role=alertdialog] button')].find((button) => button.textContent === 'Send to Google')`;
const LINE = `document.querySelector('${ROW} [role=group][aria-label="Gemini Embedding 2"]')`;
const NAME = `document.querySelector('${ROW} .model-job-model')`;
const LOCAL = { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' };

describe.skipIf(!existsSync(CHROME))('choosing a model in the cloud opens the question and presses nothing in it', () => {
  const google = fakeGoogle();
  const cleanup: (() => unknown)[] = [];
  /** What the page is told instead of the real state, as if it had not asked again yet. */
  let old: IndexStatus | undefined;
  let settingsReads = 0;
  let reset: () => void;
  let add: (n: number) => unknown;
  let status: () => Promise<IndexStatus>;
  let index: () => Promise<unknown>;
  let send: (method: string, params?: object) => Promise<{ result?: { value?: unknown } }>;
  const run = async <T>(expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value as T;
  const until = async (what: string) => {
    for (const end = Date.now() + 15_000; !await run<boolean>(`Boolean(${what})`);) {
      if (Date.now() > end) throw new Error(`Not on screen: ${what}`);
      await Bun.sleep(50);
    }
  };

  beforeAll(async () => {
    const home = temporaryHome();
    const profile = temporaryHome();
    const app = openApp(home.home, {
      keychain: memoryKeychain(), logsPath: ':memory:', fetch: google.fetch, localFetch: async () => { throw new Error('connection refused'); },
    });
    app.store.setSetting(START_SKIPPED, 'true');
    // Another choice ends whatever the test before agreed to.
    reset = () => { old = undefined; google.reply = (sent) => vectorsFor(sent); setSettings(app.store, { 'embeddings.provider': 'off' }); setSettings(app.store, LOCAL); google.sent.length = 0; };
    add = (n) => app.store.createRecords('default-notes', Array.from({ length: n }, (_, i) => ({ title: `Record ${i} ${crypto.randomUUID()}` })));
    add(1);
    await app.secrets.set('google', canaryKey(['AI', 'za']));
    status = () => dispatch(app.routes, new Request('http://lumen.test/api/embeddings/status')) as Promise<IndexStatus>;
    index = () => dispatch(app.routes, new Request('http://lumen.test/api/embeddings/index', { method: 'POST' })) as Promise<unknown>;
    const token = newSessionToken();
    const routes = app.routes.map((route) => ({ ...route, handle: (request: Parameters<typeof route.handle>[0]) => {
      if (route.path === '/api/settings' && route.method === 'GET') settingsReads += 1;
      if (route.path === '/api/embeddings/status' && old) return old;
      if (route.path === '/api/embeddings/next') old = undefined;
      return route.handle(request);
    } }));
    const server = startServer({ port: 0, token, routes, assets: await buildAssets(), rootProjectId: app.rootProjectId, logger: app.logger });
    const chrome = Bun.spawn([CHROME, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile.home}`, '--no-first-run',
      '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--window-size=1440,900', '--lang=en', 'about:blank'], { stdout: 'ignore', stderr: 'pipe' });
    cleanup.push(async () => { chrome.kill(); await chrome.exited; }, () => server.stop(true), app.close, home.cleanup, profile.cleanup);
    let told = '';
    for await (const part of chrome.stderr) {
      told += new TextDecoder().decode(part);
      if (/ws:\/\/\S+\s/.test(told)) break;
    }
    const pages = await (await fetch(`http://127.0.0.1:${/ws:\/\/[^:]+:(\d+)/.exec(told)![1]}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(pages.find((page) => page.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const waiting = new Map<number, (result: { result?: { value?: unknown } }) => void>();
    let next = 0;
    socket.onmessage = ({ data }) => { const { id, result } = JSON.parse(String(data)); const answer = waiting.get(id); if (typeof answer === 'function') answer(result ?? {}); waiting.delete(id); };
    send = (method, params = {}) => new Promise((resolve) => { waiting.set(++next, resolve); socket.send(JSON.stringify({ id: next, method, params })); });
    await send('Page.enable');
    // Every button that is pressed inside the question, by whatever means.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.hostname === '127.0.0.1') localStorage.setItem('lumen.language', 'en');
      window.pressed = []; document.addEventListener('click', (event) => { const button = event.target.closest?.('[role=alertdialog] button'); if (button) window.pressed.push(button.textContent); }, true);` });
    await send('Page.navigate', { url: sessionLink(server.port!, token) });
    await until(`document.querySelector('.sidebar')`);
  }, 60_000);
  afterAll(async () => { for (const step of cleanup) await step(); });

  const KEYS = { Enter: ['Enter', 13, '\r'], Space: [' ', 32, ' '], Tab: ['Tab', 9, ''], ArrowDown: ['ArrowDown', 40, ''] } as const;
  /** One key press as a keyboard sends it: down, the same again while it is held, and up. */
  const press = async (name: keyof typeof KEYS, repeats = 0) => {
    const [key, windowsVirtualKeyCode, text] = KEYS[name];
    const event = { key, code: name, windowsVirtualKeyCode, ...(text ? { text } : {}) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    for (let i = 0; i < repeats; i += 1) {
      await Bun.sleep(30);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: true, ...event });
    }
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const middle = (what: string) => run<[number, number]>(`(() => { const box = ${what}.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
  const clickAt = async ([x, y]: [number, number], heldMs = 0, clickCount = 1) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await Bun.sleep(heldMs);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  };
  const click = async (what: string, heldMs = 0) => {
    // The list opens with a short movement, so its place is read once it stands still and nothing else lies there.
    await Bun.sleep(400);
    for (const end = Date.now() + 15_000; ;) {
      const at = await middle(what);
      await Bun.sleep(100);
      const now = await middle(what);
      const there = await run<string>(`(() => { const [what, found] = [${what}, document.elementFromPoint(${now[0]}, ${now[1]})]; return what.contains(found) ? '' : found?.outerHTML.slice(0, 200) ?? 'nothing'; })()`);
      if (at[0] === now[0] && at[1] === now[1] && !there) return clickAt(now, heldMs);
      // What loads above it later can push it out of the window. A person scrolls to it as well.
      if (there === 'nothing') await run(`${what}.scrollIntoView({ block: 'center' })`);
      if (Date.now() > end) throw new Error(`Cannot be clicked: ${what} went from ${at} to ${now}, and there lies ${there || 'the right thing'}`);
    }
  };
  /** The question, opened with the mouse. */
  const ask = async () => {
    await click(LIST);
    await until(GOOGLE);
    await click(GOOGLE);
    await until(SEND);
  };
  const agreed = async (model = 'gemini-embedding-2') => {
    for (let i = 0; i < 60 && !(await status()).next; i += 1) await Bun.sleep(50);
    expect((await status()).next).toMatchObject({ provider: 'google', model });
  };
  const notAgreed = async () => {
    await Bun.sleep(200);
    expect(await run<boolean>(`Boolean(${DIALOG})`)).toBe(true);
    expect((await status()).next).toBeUndefined();
    expect(google.sent).toHaveLength(0);
  };
  /** The closed list of sources on a fresh page, with nothing agreed to. */
  const start = async () => {
    reset();
    await run(`location.hash = '#/home?settingsTab=models'`);
    await send('Page.reload');
    await Bun.sleep(300);
    await until(`document.querySelector('${ROW} button[aria-expanded=false]')`);
    await run(`document.querySelector('${ROW} button[aria-expanded=false]').click()`);
    await until(LIST);
    await run(`${LIST}.scrollIntoView({ block: 'center' })`);
  };
  const onlyAsked = async () => {
    await until(DIALOG);
    await Bun.sleep(600);
    expect(await run<string>(`${DIALOG}?.innerText ?? 'closed'`)).toContain('Send to Google');
    expect(await run<string[]>('window.pressed')).toEqual([]);
    expect((await status()).next).toBeUndefined();
    expect(google.sent).toHaveLength(0);
  };

  for (const [name, repeats] of [['Enter', 0], ['Enter held down', 20]] as const) {
    test(name, async () => {
      await start();
      await run(`${LIST}.focus()`);
      await press('Enter');
      await until(GOOGLE);
      // The list takes the focus a moment after it is drawn, and moves it a moment after each arrow key.
      await until(`document.activeElement?.getAttribute('role') === 'option'`);
      for (let i = 0; i < 6 && !await run<boolean>(`document.activeElement === ${GOOGLE}`); i += 1) {
        await press('ArrowDown');
        await Bun.sleep(150);
      }
      expect(await run<boolean>(`document.activeElement === ${GOOGLE}`)).toBe(true);
      await press('Enter', repeats);
      await onlyAsked();
    }, 60_000);
  }

  for (const [name, heldMs] of [['the mouse', 0], ['the mouse held down', 700]] as const) {
    test(name, async () => {
      await start();
      await click(LIST);
      await until(GOOGLE);
      await click(GOOGLE, heldMs);
      await onlyAsked();
    }, 60_000);
  }

  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    test(`a double click on the list with the agreeing button exactly under it, at ${width} x ${height}`, async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      try {
        // Where the button is, so that the question can be moved until the button lies under the list item.
        await start();
        await ask();
        await Bun.sleep(400);
        const button = await middle(SEND);
        for (const { gapMs, heldMs } of [{ gapMs: 60, heldMs: 30 }, { gapMs: 150, heldMs: 30 }, { gapMs: 400, heldMs: 30 }, { gapMs: 150, heldMs: 1_500 }]) {
          await start();
          await click(LIST);
          await until(GOOGLE);
          await Bun.sleep(400);
          const item = await middle(GOOGLE);
          await run(`(() => { const sheet = document.styleSheets[0]; sheet.insertRule('[role=alertdialog] { margin: ${item[1] - button[1]}px 0 0 ${item[0] - button[0]}px !important; }', sheet.cssRules.length); })()`);
          await clickAt(item);
          await Bun.sleep(gapMs);
          await clickAt(item, heldMs, 2);
          await notAgreed();
          // The place was right: the button is under the pointer, and a click there agrees once there was time to read.
          await until(`${SEND} && !${SEND}.disabled`);
          await Bun.sleep(100);
          expect(await run<boolean>(`document.elementFromPoint(${item[0]}, ${item[1]})?.closest('button') === ${SEND}`)).toBe(true);
          await notAgreed();
          await clickAt(item, 30);
          await agreed();
        }
      } finally {
        await send('Emulation.clearDeviceMetricsOverride');
      }
    }, 120_000);
  }

  test('another model chosen in the question needs its own moment before the button works', async () => {
    await start();
    await ask();
    await until(`!${SEND}.disabled`);
    await click(`${DIALOG}.querySelector('[role=combobox]')`);
    const older = `[...document.querySelectorAll('[role=option]')].find((item) => item.textContent.includes('001'))`;
    await until(older);
    await Bun.sleep(400);
    const button = await middle(SEND);
    await clickAt(await middle(older));
    await Bun.sleep(150);
    await clickAt(button, 30, 2);
    await notAgreed();
    await until(`!${SEND}.disabled`);
    await click(SEND);
    await agreed('gemini-embedding-001');
  }, 60_000);

  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} on the agreeing button agrees`, async () => {
      await start();
      await ask();
      await until(`!${SEND}.disabled`);
      for (let i = 0; i < 8 && !await run<boolean>(`document.activeElement === ${SEND}`); i += 1) await press('Tab');
      expect(await run<boolean>(`document.activeElement === ${SEND}`)).toBe(true);
      await notAgreed();
      await press(key);
      await agreed();
    }, 60_000);
  }

  test('a screen reader, which clicks without a pointer, agrees once the button works and not before', async () => {
    await start();
    await ask();
    await run(`${SEND}.click()`);
    await notAgreed();
    await until(`!${SEND}.disabled`);
    await run(`${SEND}.click()`);
    await agreed();
  }, 60_000);

  test('Stop on a page that still shows the building goes back to the model from before', async () => {
    await start();
    await ask();
    await until(`!${SEND}.disabled`);
    await click(SEND);
    await agreed();
    await until(LINE);
    old = await status();
    await index();
    expect(await status()).toMatchObject({ provider: 'google', state: 'ready' });
    expect(await run<boolean>(`Boolean(${LINE})`)).toBe(true);
    await click(`${LINE}.querySelector('button')`);
    await until(`!${LINE}`);
    expect(await status()).toMatchObject({ provider: 'ollama', model: 'tiny-embed' });
    await until(`${NAME}?.innerText.includes('Tiny Embed')`);
    const sent = google.sent.length;
    add(1);
    await index().catch(() => {});
    expect(google.sent).toHaveLength(sent);
  }, 60_000);

  test('chosen on purpose, the new index has its own line, and its model has the row once it is in use', async () => {
    await start();
    add(40);
    const before = settingsReads;
    await ask();
    await until(`!${SEND}.disabled`);
    await click(SEND);
    await agreed();
    await until(LINE);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await Bun.sleep(300);
    // On a phone nothing in it leaves the row or lies under its button.
    expect(await run<string[]>(`(() => { const row = document.querySelector('${ROW}').getBoundingClientRect(); const stop = ${LINE}.querySelector('button').getBoundingClientRect();
      return [...${LINE}.querySelectorAll('span')].filter((item) => { const box = item.getBoundingClientRect();
        return box.right > row.right || (box.right > stop.left && box.left < stop.right && box.bottom > stop.top && box.top < stop.bottom); }).map((item) => item.textContent); })()`)).toEqual([]);
    await send('Emulation.clearDeviceMetricsOverride');
    // Every record takes longer than the page needs to load its settings again after the yes, so it still has the old ones.
    google.reply = async (sent) => { await Bun.sleep(900); return vectorsFor(sent); };
    const done = index();
    for (let i = 0; i < 60 && settingsReads === before; i += 1) await Bun.sleep(50);
    await Bun.sleep(1_000);
    expect(settingsReads).toBeGreaterThan(before);
    const reads = settingsReads;
    expect((await status()).next).toMatchObject({ state: 'indexing' });
    expect(await run<string>(`${NAME}.innerText`)).toContain('Tiny Embed');
    await done;
    expect(settingsReads).toBe(reads);
    expect(await status()).toMatchObject({ provider: 'google', state: 'ready' });
    await until(`${NAME}?.innerText.includes('Gemini Embedding 2')`);
    expect(await run<string>(`${NAME}.innerText`)).not.toContain('Tiny Embed');
    expect(await run<string>(`${NAME}.innerText`)).toContain('Cloud');
  }, 60_000);
});
