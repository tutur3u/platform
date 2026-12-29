// Usage: electron test/pages-window.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up,
// and the folder of the app is thrown away. It opens the app's own pages in a
// real window, tries every way out of them, and writes pictures into OUT.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createOwnPages } from '../dist/main/pages/own-pages.js';
import { SideLists } from '../dist/main/side/lists.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';

const out = process.argv.at(-1);
const root = mkdtempSync(join(tmpdir(), 'pages-window-'));
app.setPath('userData', join(root, 'app'));
app.enableSandbox();
registerOwnScheme();
app.on('window-all-closed', () => {});
const stop = setTimeout(() => {
  console.log('RED too slow');
  app.exit(1);
}, 120_000);

let red = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    red += 1;
    console.log(`RED   ${name}: ${error.message}`);
  }
}
async function until(probe, what, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}

async function all() {
  const reached = [];
  const server = createServer((request, response) => {
    reached.push(request.url);
    response.setHeader('access-control-allow-origin', '*');
    response.end('x');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const outside = `http://127.0.0.1:${server.address().port}`;

  const asked = [];
  const links = [];
  /** What the page "Apps" is told. All of it is made up. */
  const apps = {
    ...{ signedIn: false, here: false, pins: ['tasks', 'calendar'] },
    ...{ open: null, hasOwn: false, own: ['tools', 'chat'] },
    ...{ kept: [], offline: false },
  };
  const window = new BaseWindow({ width: 1280, height: 860, show: true });
  const pages = createOwnPages({
    side: new SideLists(),
    apps: ['tools', 'chat', 'slides'],
    colour: '#fffbfa',
    calls: createOwnCalls(
      [
        {
          names: ['echo', 'click'],
          afterClick: ['click'],
          run(name, value) {
            asked.push([name, value]);
            return { ok: true, value };
          },
        },
        { names: ['apps.state'], run: () => ({ ok: true, value: apps }) },
      ],
      () => true
    ),
    openLink: (url) => links.push(url),
    leaves: () => false,
    closes: async () => false,
    changed() {},
  });
  void pages.open();
  window.contentView.addChildView(pages.view);
  const size = (width, height) => {
    window.setContentSize(width, height);
    pages.view.setBounds({ x: 0, y: 0, width, height });
  };
  size(1208, 860);
  const { webContents: contents } = pages.view;
  contents.on('console-message', ({ message }) =>
    console.log(`page: ${message}`)
  );
  const run = (code) => contents.executeJavaScript(code);
  const text = () => run('document.body.innerText');
  const tiles = () =>
    run(`document.querySelectorAll('[data-app-tile]').length`);
  const picture = async (name) => {
    await sleep(500);
    writeFileSync(
      join(out, `${name}.png`),
      (await contents.capturePage()).toPNG()
    );
  };
  /** A real press of the mouse, in the middle of an element. */
  const press = async (selector) => {
    const { x, y } = await run(
      `(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }; })()`
    );
    contents.sendInputEvent({
      type: 'mouseDown',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    contents.sendInputEvent({
      type: 'mouseUp',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
  };

  await check('the pages open, at "Apps"', async () => {
    await until(() => pages.state === 'open', 'open');
    await until(async () => (await tiles()) > 20, 'the apps');
    assert.equal(pages.item, 'apps');
    assert.equal(
      await run(
        `document.querySelector('[data-app-title] > span').textContent`
      ),
      await run('document.title')
    );
    assert.equal(
      await run(`document.querySelector('[data-app-title]').offsetHeight`),
      52
    );
    assert.equal(await run('location.origin'), 'tuturuuu-pages://app');
  });
  await check('the page has no way to write a file by itself', async () => {
    const ways = ['showSaveFilePicker', 'showOpenFilePicker'];
    for (const way of [...ways, 'showDirectoryPicker'])
      assert.equal(await run(`typeof window.${way}`), 'undefined', way);
  });
  await check('the font of the app comes from its own files', async () => {
    // It throws if the rule of the page refuses the file.
    const loaded = await run(
      `document.fonts.load('600 16px "Nunito Variable"', 'Aệ').then((all) => all.map(({ status }) => status).join())`
    );
    assert.match(loaded, /^loaded(?:,loaded)*$/);
  });
  await check('Sorbet, light and dark as the system is', async () => {
    nativeTheme.themeSource = 'light';
    await until(
      () =>
        run(
          `document.documentElement.dataset.ui === 'sorbet' && !document.documentElement.classList.contains('dark')`
        ),
      'light'
    );
    await picture('apps-light');
    nativeTheme.themeSource = 'dark';
    await until(
      () => run(`document.documentElement.classList.contains('dark')`),
      'dark'
    );
    await picture('apps-dark');
    nativeTheme.themeSource = 'light';
  });
  await check('the search finds an app, or none', async () => {
    const type = (value) =>
      run(
        `(() => { const field = document.querySelector('input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)}); field.dispatchEvent(new Event('input', { bubbles: true })); })()`
      );
    await type('zzzz');
    await until(async () => (await tiles()) === 0, 'nothing');
    await type('git');
    await until(
      async () =>
        !(await run(`document.querySelector('[data-app-tile=git]') !== null`)),
      'Git hidden'
    );
    await type('notes');
    await until(async () => (await tiles()) > 0, 'one');
    await type('');
    await until(async () => (await tiles()) > 20, 'all');
  });
  await check('the column folds, and a small window has a menu', async () => {
    // Chat is the page here that has a column. Nothing answers its calls.
    pages.go('/chat');
    const wide = () =>
      run(
        `document.querySelector('[data-sidebar-mode]')?.getBoundingClientRect().width ?? 0`
      );
    await until(async () => (await wide()) === 232, 'the column');
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'B',
      modifiers: [process.platform === 'darwin' ? 'meta' : 'control'],
    });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'B' });
    await until(async () => (await wide()) === 72, 'folded');
    assert.equal(
      await run(`document.querySelector('[data-app-title]').offsetHeight`),
      52
    );
    await picture('column-folded');
    contents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'B',
      modifiers: [process.platform === 'darwin' ? 'meta' : 'control'],
    });
    await until(async () => (await wide()) === 232, 'open');
    size(520, 700);
    await until(async () => (await wide()) === 0, 'no column');
    await picture('small');
    await press('header button');
    await until(
      () => run(`Boolean(document.querySelector('[role=dialog]'))`),
      'the menu'
    );
    await picture('small-menu');
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(
      () => run(`!document.querySelector('[role=dialog]')`),
      'the menu is closed'
    );
    size(1208, 860);
  });
  await check('another place, its address, and back', async () => {
    pages.go('/tools');
    await until(async () => /QR/.test(await text()), 'the tools');
    await until(() => pages.item === 'tools', 'its name');
    await run(`location.hash = '#/tools/other'`);
    await until(() => pages.place === '/tools/other', 'its own link');
    // The bar names the app only, so the person stays where they are in it.
    pages.go('/tools');
    await sleep(200);
    assert.equal(await run('location.hash'), '#/tools/other');
    assert.equal(pages.back(), true);
    await until(() => pages.place === '/tools', 'back');
    pages.go('/nowhere');
    await until(
      () => run(`Boolean(document.querySelector('[role=status] h1'))`),
      'no page'
    );
    await picture('missing');
    // Settings has a view of its own.
    pages.go('/settings');
    await sleep(200);
    assert.equal(await run('location.hash'), '#/nowhere');
    pages.go('/apps');
    await until(async () => (await tiles()) > 20, 'the apps');
  });
  // A window 1024 and 1280 wide, without the 256 of the sidebar beside them.
  for (const width of [1024 - 256, 1279 - 256, 1280 - 256])
    await check(
      `nothing lies over the text of slides at ${width}`,
      async () => {
        size(width, 700);
        pages.go('/slides/new');
        await until(
          () => run(`Boolean(document.querySelector('textarea'))`),
          'the text'
        );
        await sleep(300);
        await picture(`slides-${width}`);
        const over = await run(`(() => {
        const field = document.querySelector('textarea');
        field.scrollIntoView({ block: 'center' });
        const { x, y, width, height } = field.getBoundingClientRect();
        const parts = [0.1, 0.5, 0.9];
        return parts.flatMap((down) => parts.map((along) =>
          document.elementFromPoint(x + width * along, y + height * down)
        )).filter((one) => one !== field).length;
      })()`);
        assert.equal(over, 0, `${over} of 9 points are covered`);
        pages.go('/apps');
        await until(async () => (await tiles()) > 20, 'the apps');
      }
    );
  size(1208, 860);
  await check('a call reaches its table, and only by its name', async () => {
    const call = (name, value = {}) =>
      run(
        `window.tuturuuu.call(${JSON.stringify(name)}, ${JSON.stringify(value)})`
      );
    assert.deepEqual(await call('echo', { a: 1 }), {
      ok: true,
      value: { a: 1 },
    });
    assert.deepEqual(await call('tasks'), { ok: false, why: 'failed' });
    await sleep(1_100);
    assert.deepEqual(await call('click'), { ok: false, why: 'failed' });
    await press('h1');
    await sleep(100);
    assert.equal((await call('click')).ok, true);
    assert.equal((await call('click')).ok, false);
    assert.equal(
      (await run(`window.lumenEngine.call(1, 'all', {})`)).ok,
      false
    );
  });
  await check('what is typed is saved before the app closes', async () => {
    assert.equal(await pages.mayClose(), true);
    await run(`window.off = window.tuturuuu.onSave(async () => false); 0`);
    assert.equal(await pages.mayClose(), false);
    await run(`window.off(); window.tuturuuu.onSave(async () => true); 0`);
    assert.equal(await pages.mayClose(), true);
  });
  await check('no way out of the page', async () => {
    reached.length = 0;
    const ways = {
      fetch: `fetch('${outside}/fetch')`,
      'fetch without cors': `fetch('${outside}/nocors', { mode: 'no-cors' })`,
      socket: `new Promise((yes, no) => { const it = new WebSocket('${outside.replace('http', 'ws')}/socket'); it.onopen = yes; it.onerror = no; })`,
      image: `new Promise((yes, no) => { const it = new Image(); it.onload = yes; it.onerror = no; it.src = '${outside}/image'; })`,
      style: `new Promise((yes, no) => { const it = document.createElement('link'); it.rel = 'stylesheet'; it.onload = yes; it.onerror = no; it.href = '${outside}/style'; document.head.append(it); })`,
      script: `new Promise((yes, no) => { const it = document.createElement('script'); it.onload = yes; it.onerror = no; it.src = '${outside}/script'; document.head.append(it); })`,
      worker: `new Promise((yes, no) => { const it = new Worker('/assets/app.js'); it.onmessage = yes; it.onerror = no; })`,
      list: `fetch('/list.json').then((it) => { if (!it.ok) throw 0; })`,
    };
    for (const [name, code] of Object.entries(ways)) {
      const arrived = await Promise.race([
        run(
          `Promise.resolve().then(() => ${code}).then(() => true, () => false)`
        ),
        sleep(2_000).then(() => false),
      ]);
      assert.equal(arrived, false, name);
    }
    await run(`navigator.sendBeacon('${outside}/beacon', 'x'); 0`);
    await run(
      `(() => { const it = document.createElement('iframe'); it.src = '${outside}/frame'; document.body.append(it); })()`
    );
    await run(
      `(() => { const it = document.createElement('form'); it.action = '${outside}/form'; document.body.append(it); it.submit(); })()`
    );
    await run(`location.href = '${outside}/go'; 0`).catch(() => {});
    await sleep(500);
    assert.equal(
      await run('typeof RTCPeerConnection + typeof WebTransport'),
      'undefinedundefined'
    );
    assert.equal(await run('location.origin'), 'tuturuuu-pages://app');
    assert.deepEqual(reached, []);
    // The control: from outside of the page this address does answer.
    assert.equal(await (await fetch(`${outside}/control`)).text(), 'x');
    assert.deepEqual(reached, ['/control']);
  });
  await check(
    'a link opens outside, once, and only after a click',
    async () => {
      await sleep(1_100);
      await run(`window.open('https://example.com/quiet'); 0`);
      assert.deepEqual(links, []);
      await press('h1');
      await sleep(50);
      await run(
        `window.open('https://example.com/one'); window.open('https://example.com/two'); 0`
      );
      await sleep(100);
      assert.deepEqual(links, ['https://example.com/one']);
    }
  );
  await check('a page that is lost comes back', async () => {
    contents.forcefullyCrashRenderer();
    await until(() => pages.state !== 'open', 'lost');
    await until(() => pages.state === 'open', 'open again');
    await until(async () => (await tiles()) > 20, 'the page');
  });
  await check('closed and opened again', async () => {
    await pages.close();
    assert.equal(pages.state, 'closed');
    assert.equal(pages.view, null);
    await pages.open();
    assert.equal(pages.state, 'open');
    await pages.close();
  });
  clearTimeout(stop);
  server.close();
  window.destroy();
  rmSync(root, { recursive: true, force: true });
  console.log(red ? `RESULT RED ${red}` : 'RESULT GREEN');
  app.exit(red ? 1 : 0);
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
