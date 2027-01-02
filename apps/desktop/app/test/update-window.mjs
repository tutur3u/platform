// Usage: node test/update-window.mjs, after `bun run build`, on a computer with
// a screen. It opens the sidebar's own page with its real script, open and
// folded, in a window that is never shown, and looks whether the update button
// is there. Node runs Electron, and removes its folder once it has ended.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (!process.versions.electron) {
  const folder = mkdtempSync(join(tmpdir(), 'update-window-'));
  const { default: electron } = await import('electron');
  const { status } = spawnSync(electron, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    env: { ...process.env, UPDATE_WINDOW_FOLDER: folder },
  });
  rmSync(folder, { recursive: true });
  process.exit(status ?? 1);
}
const { app, BaseWindow } = await import('electron');

const root = process.env.UPDATE_WINDOW_FOLDER;
assert.ok(root, 'start it with node');
app.setPath('userData', root);
app.commandLine.appendSwitch('user-data-dir', root);
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// No icon in the Dock, and the focus stays where it is.
app.setActivationPolicy('accessory');

const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 60_000);

const news = (more) => ({
  ...{ is: 'none', available: '53', current: '52', progress: null },
  ...{ failed: null, why: null, canRetry: false, auto: true, when: 'idle' },
  ...{ modes: ['idle'], checkedAt: null, offerEndedAt: null },
  ...more,
});
/** Each with whether there is something to update. */
const STATES = [
  ['no updater, or updates switched off', null, false],
  ['no update', news({ available: null }), false],
  ['checking', news({ is: 'checking' }), false],
  [
    'no connection',
    news({ is: 'failed', failed: 'check', why: 'offline' }),
    false,
  ],
  [
    'downloading',
    news({ is: 'loading', progress: { done: 4, total: 10 } }),
    true,
  ],
  ['ready', news({ is: 'ready' }), true],
  ['download failed', news({ is: 'failed', failed: 'download' }), true],
];

async function run() {
  const load = (name) => import(`../dist/main/${name}.js`);
  const [{ createBarView }, { stringsFor }, { tellBadge }, { badgeOf }] =
    await Promise.all(
      ['bar-view', 'strings', 'updates/badge', 'updates/notice-state'].map(load)
    );
  const window = new BaseWindow({ width: 256, height: 640, show: false });
  const bar = createBarView({
    text: stringsFor('en'),
    locale: 'en',
    hasLumen: true,
    hasPages: true,
    pins: () => undefined,
    rows: () => 3,
    hasSearch: () => true,
    open() {},
    press() {},
    profile() {},
    hover() {},
  });
  const page = bar.view.webContents;
  const done = new Promise((resolve) => page.once('did-finish-load', resolve));
  window.contentView.addChildView(bar.view);
  const wide = (width) =>
    bar.view.setBounds({ x: 0, y: 0, width, height: 640 });
  wide(256);
  await done;
  const seen = () =>
    page.executeJavaScript(
      `document.querySelector('.foot .up').checkVisibility()`
    );
  const wrong = [];
  const look = async (name, expected) => {
    await sleep(100);
    const is = await seen();
    say(
      `${is === expected ? 'ok   ' : 'WRONG'} ${name}: ${is ? 'there' : 'gone'}`
    );
    if (is !== expected) wrong.push(name);
  };
  await look('before the first state', false);
  bar.update({
    ...{ active: 'home', signedIn: true, here: false },
    ...{ library: 'Personal', saves: null, leaving: false },
  });
  for (const folded of [false, true]) {
    bar.setFolded(folded);
    wide(folded ? 120 : 256);
    for (const [name, state, expected] of STATES) {
      tellBadge(badgeOf(state, false, false));
      await look(`${folded ? 'folded' : 'open'}, ${name}`, expected);
    }
  }
  assert.deepEqual(wrong, []);
}

app.whenReady().then(async () => {
  try {
    await run();
    say('RESULT GREEN');
    app.exit(0);
  } catch (error) {
    say(`RESULT RED ${error.message}`);
    app.exit(1);
  } finally {
    clearTimeout(stop);
  }
});
