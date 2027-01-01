// Usage: electron test/settings-window.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up,
// and the folder of the app is thrown away. It opens Settings over the app's
// own pages in a real window, looks for a way from one to the other, and
// writes pictures into OUT.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow } from 'electron';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createOwnPages } from '../dist/main/pages/own-pages.js';
import { SideLists } from '../dist/main/side/lists.js';
import { createSettingsPages } from '../dist/main/pages/settings-pages.js';
import { appFacts } from '../dist/main/settings/facts.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';
import { SOURCE } from '../dist/shared/build.js';

const out = process.argv.at(-1);
const root = mkdtempSync(join(tmpdir(), 'settings-window-'));
app.setPath('userData', join(root, 'app'));
app.enableSandbox();
registerOwnScheme();
app.on('window-all-closed', () => {});
const stop = setTimeout(() => {
  console.log('RED too slow');
  app.exit(1);
}, 60_000);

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

// Exercise the actual Electron versions with a synthetic app release.
let hasEngine = true;
const facts = () => ({
  ...appFacts(
    {
      update: null,
      channels: {
        current: 'canary',
        choices: ['stable', 'nightly', 'canary'],
        ready: [],
        canOpen: false,
        opening: null,
      },
    },
    { lumen: false, engine: hasEngine },
    ['notes'],
    false,
    true
  ),
  ...{ name: 'Tuturuuu', version: '1.0.1', channel: 'canary', build: 4 },
  ...{ commit: 'a'.repeat(40), time: '2026-12-25T11:00:00Z' },
  privatePath: '/Users/example',
});

async function all() {
  SOURCE.engine = '0.7.0';
  const reached = [];
  let closes = 0;
  const calls = createOwnCalls(
    [
      {
        names: ['settings.facts', 'settings.close', 'appLock', 'apps.state'],
        run(name) {
          reached.push(name);
          if (name === 'settings.close') closes += 1;
          const lock = { on: false, after: 5, hasTouchId: true };
          const value = { 'settings.facts': facts(), appLock: lock }[name];
          return { ok: true, value: value ?? null };
        },
      },
    ],
    () => true
  );
  const openLink = () => {};
  const window = new BaseWindow({ width: 1280, height: 860, show: true });
  const whole = { x: 0, y: 0, width: 1280, height: 860 };
  window.setContentSize(1280, 860);
  const pages = createOwnPages({
    side: new SideLists(),
    ...{ apps: ['notes'], colour: '#fffbfa', calls, openLink },
    leaves: () => false,
    closes: async () => false,
    changed() {},
  });
  const settings = createSettingsPages({
    ...{ calls, openLink },
    changed() {},
    opened() {},
  });
  await pages.open();
  window.contentView.addChildView(pages.view);
  pages.view.setBounds(whole);
  settings.open('/settings/about');
  await until(() => settings.view, 'Settings');
  window.contentView.addChildView(settings.view);
  settings.view.setBounds(whole);
  const behind = pages.view.webContents;
  const over = settings.view.webContents;
  const picture = async (name) => {
    await sleep(500);
    const image = await over.capturePage();
    writeFileSync(join(out, `${name}.png`), image.toPNG());
  };

  await check('Settings shows what the app says of itself', async () => {
    const text = () => over.executeJavaScript('document.body.innerText');
    await until(async () => (await text()).includes('1.0.1'), 'the version');
    await picture('settings-about');
  });
  await check(
    'About copies the closed details and opens them by keyboard',
    async () => {
      over.focus();
      const card = '[data-page] section[aria-label="Tuturuuu"]';
      // Capture only this test page's write. Never touch the system clipboard.
      await over.executeJavaScript(`(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.copied = text; } }
      });
      const card = document.querySelector('${card}');
      if (card.querySelector('details').open) throw Error('details open');
      card.querySelector('button').click();
      card.querySelector('summary').focus();
    })()`);
      const copied = await over.executeJavaScript('window.copied');
      assert.equal(copied.match(/: 1\.0\.1$/gmu)?.length, 1);
      assert.doesNotMatch(copied, /Users|example|notes|signedIn|isHere/);
      assert.match(copied, /Bun: \d+\.\d+\.\d+/u);
      assert.doesNotMatch(copied, /Vite/u);
      for (const key of ['electron', 'chrome', 'node', 'v8']) {
        const version = process.versions[key];
        assert.ok(version && copied.includes(version), `${key} ${version}`);
      }
      // Whatever this Electron calls its parts, each row has a value.
      assert.doesNotMatch(copied, /: (Unavailable|Không có thông tin)$/mu);
      assert.ok(over.isFocused(), 'Settings must have keyboard focus');
      await over.executeJavaScript(`(() => {
        const summary = document.querySelector('${card} summary');
        if (document.activeElement !== summary) throw Error('summary lost focus');
        summary.addEventListener('keypress', event => {
          window.detailsEnter = [event.isTrusted, event.charCode];
        }, { once: true });
      })()`);
      // Blink activates a summary on Enter's carriage-return keypress.
      over.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      over.sendInputEvent({ type: 'char', keyCode: '\r' });
      over.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      await until(
        () => over.executeJavaScript('Boolean(window.detailsEnter)'),
        'summary received Enter'
      );
      assert.deepEqual(await over.executeJavaScript('window.detailsEnter'), [
        true,
        13,
      ]);
      await until(
        () =>
          over.executeJavaScript(
            `document.querySelector('${card} details').open`
          ),
        'technical details'
      );
      const rows = await over.executeJavaScript(
        `Array.from(document.querySelectorAll('${card} dl > div'), row =>
        row.querySelector('dt').textContent + ': ' + row.querySelector('dd').textContent)`
      );
      assert.equal(
        rows.filter((row) => row.endsWith(': ' + SOURCE.engine)).length,
        0
      );
      assert.ok(!copied.includes(SOURCE.engine));
      // The page shows the build time as an age, and the copy keeps UTC.
      const built = await over.executeJavaScript(
        `Array.from(document.querySelectorAll('${card} dl > div')).findIndex(row => row.querySelector('time')?.dateTime === '2026-12-25T11:00:00.000Z')`
      );
      assert.ok(built >= 0, 'the build time');
      const [title, ...lines] = copied.split('\n');
      assert.equal(title, 'Tuturuuu');
      assert.match(lines[built], /2026.* UTC$/u);
      assert.match(lines[built], /11:00:00/u);
      const others = (all) => all.filter((_, at) => at !== built);
      assert.equal(lines.length, rows.length);
      assert.deepEqual(others(lines), others(rows));
      await picture('settings-about-details');
    }
  );
  await check('About returns from the list in a narrow window', async () => {
    const view = settings.view;
    const inPane = (pane) =>
      over.executeJavaScript(
        `!!document.querySelector('[data-settings-shell-pane="${pane}"]')`
      );
    try {
      view.setBounds({ ...whole, width: 390 });
      await until(() => over.executeJavaScript('innerWidth === 390'), 'narrow');
      await over.executeJavaScript(
        "document.querySelector('.settings-shell-list').click()"
      );
      await until(() => inPane('nav'), 'the list');
      settings.open('/settings/about');
      await until(() => inPane('content'), 'About again');
      assert.equal(
        await over.executeJavaScript(`(() => {
          const card = document.querySelector('[data-page] section[aria-label="Tuturuuu"]');
          return card.clientWidth > 0 && card.scrollWidth <= card.clientWidth;
        })()`),
        true
      );
    } finally {
      view.setBounds(whole);
    }
  });
  await check('they have a session each, and Settings keeps nothing', () => {
    assert.notEqual(over.session, behind.session);
    assert.equal(over.session.isPersistent(), false);
  });
  await check('no message and no stored value gets across', async () => {
    const listen = `(() => {
      window.heard = [];
      const channel = new BroadcastChannel('try');
      channel.onmessage = ({ data }) => window.heard.push(data);
      window.channel = channel;
      localStorage.setItem('try', 'mine');
      sessionStorage.setItem('try', 'mine');
    })()`;
    await behind.executeJavaScript(listen);
    const stored = `[localStorage.getItem('try'), sessionStorage.getItem('try')]`;
    assert.deepEqual(await over.executeJavaScript(stored), [null, null]);
    await over.executeJavaScript(listen);
    for (const page of [behind, over])
      await page.executeJavaScript(`window.channel.postMessage('hello')`);
    await sleep(500);
    for (const page of [behind, over])
      assert.deepEqual(await page.executeJavaScript('window.heard'), []);
    // The same test hears a second channel in the same page.
    await over.executeJavaScript(
      `new BroadcastChannel('try').postMessage('here')`
    );
    await sleep(200);
    assert.deepEqual(await over.executeJavaScript('window.heard'), ['here']);
  });
  await check(
    'its page is a dialog, clear around it and solid inside',
    async () => {
      const colour = (selector) =>
        over.executeJavaScript(
          `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`
        );
      assert.equal(await colour('body'), 'rgba(0, 0, 0, 0)');
      assert.doesNotMatch(
        await colour('.settings-surface'),
        /, 0(?:\.\d+)?\)$|\/ 0/
      );
    }
  );
  await check('Escape asks the app to close it', async () => {
    over.focus();
    for (const type of ['keyDown', 'keyUp'])
      over.sendInputEvent({ type, keyCode: 'Escape' });
    await until(() => closes > 0, 'the call');
  });
  await check(
    'once closed, its page is gone and nothing was kept',
    async () => {
      settings.close();
      await until(() => over.isDestroyed(), 'the end');
      hasEngine = false;
      settings.open('/settings/about');
      await until(() => settings.view, 'Settings again');
      const again = settings.view.webContents;
      const kept = await again.executeJavaScript(`localStorage.getItem('try')`);
      assert.equal(kept, null);
      await until(
        () =>
          again.executeJavaScript("document.body.innerText.includes('1.0.1')"),
        'About without an engine'
      );
      const allText = await again.executeJavaScript(
        'document.body.textContent'
      );
      assert.ok(!allText.includes(SOURCE.engine));
      settings.close();
    }
  );
  clearTimeout(stop);
  await pages.close();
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
