// Usage: electron test/top-window.mjs
// [first|large|full|full-large] light|dark <folder for pictures>, after `bun run build`
// and `bun run build:pages`, on a computer with a screen. It starts the whole
// app with nobody signed in, in a folder that is thrown away. Nothing may stand
// under the buttons of the window or on the edge that moves it.
// first: the very first page, where there is no sidebar yet.
// large: the largest text. full: fills the screen for some seconds, and
// full-large does so with the largest text.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  app,
  BaseWindow,
  Menu,
  nativeTheme,
  session,
  webContents,
  WebContentsView,
} from 'electron';

const [theme, pictures] = process.argv.slice(-2);
const kind =
  ['first', 'large', 'full-large', 'full'].find((one) =>
    process.argv.includes(one)
  ) ?? 'usual';
mkdirSync(pictures, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'top-window-'));
const folder = join(root, 'app');
mkdirSync(folder);
if (kind !== 'first') writeFileSync(join(folder, 'started'), '');
if (kind.endsWith('large'))
  writeFileSync(join(folder, 'look.json'), JSON.stringify({ textSize: '130' }));
app.setPath('userData', folder);
app.commandLine.appendSwitch('user-data-dir', folder);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const say = (text) => process.stdout.write(`${text}\n`);
let red = 0;
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 60_000);

const WEBSITE =
  '<!doctype html><html lang="en"><title>Website</title><style>:root { color-scheme: light dark; } body { margin: 0; } header { padding: 12px; }</style><header><button>Log in</button></header>';

/** Everything that can be seen in the window, the uppermost first. */
function shown(window) {
  const found = [];
  const walk = (view, x, y) => {
    if (!view.getVisible()) return;
    const box = view.getBounds();
    const at = { x: x + box.x, y: y + box.y };
    for (const child of [...view.children].reverse()) walk(child, at.x, at.y);
    const page = view.webContents;
    if (page && !page.isDestroyed() && box.width && box.height)
      found.push({ page, ...at });
  };
  walk(window.contentView, 0, 0);
  return found;
}

/** Runs in a page: what can be used there and lies in this place. */
const UNDER = (x, y, width, height) => `(() => {
  const found = [];
  for (const one of document.querySelectorAll('button, a[href], input, textarea, select, [role=button], [tabindex="0"]')) {
    const box = one.getBoundingClientRect();
    if (!box.width || !box.height || box.right <= ${x} || box.left >= ${x + width} || box.bottom <= ${y} || box.top >= ${y + height}) continue;
    const middle = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, box.x + box.width / 2)), Math.min(innerHeight - 1, Math.max(0, box.y + box.height / 2)));
    if (middle && (one.contains(middle) || middle.contains(one))) found.push(one.localName + ' "' + (one.getAttribute('aria-label') ?? one.textContent ?? '').trim().slice(0, 30) + '" at ' + Math.round(box.x) + ',' + Math.round(box.y));
  }
  const edge = getComputedStyle(document.documentElement, '::before');
  const strip = document.querySelector('nav .strip');
  const bar = strip && getComputedStyle(strip);
  return { found, moves: [edge, bar].some((style) => style?.getPropertyValue('app-region') === 'drag' || style?.webkitAppRegion === 'drag') };
})()`;

async function look(window, name) {
  const faults = [];
  const full = window.isFullScreen();
  const { width } = window.getContentBounds();
  const pages = shown(window);
  if (!pages.length) faults.push('no page at all');
  for (const { page, x, y } of pages) {
    const buttons = full ? [] : [[0, 0, 80, 46]];
    for (const place of [...buttons, [0, 0, width, 8]]) {
      const [left, top, wide, high] = place;
      const { found, moves } = await page.executeJavaScript(
        UNDER(left - x, top - y, wide, high)
      );
      faults.push(...found);
      if (!full && !moves && y === 0) faults.push('a page without the edge');
    }
  }
  if (faults.length) red += 1;
  say(
    `${faults.length ? 'RED  ' : 'ok   '} ${theme} ${kind} ${name}${faults.length ? `: ${[...new Set(faults)].join('; ')}` : ''}`
  );
  await picture(window, name);
}

/** Each page by itself. A picture of the window would need the permission to record the screen. */
async function picture(window, name) {
  for (const [at, { page }] of shown(window).entries())
    writeFileSync(
      join(pictures, `top-${theme}-${kind}-${name}-${at}.png`),
      (await page.capturePage()).toPNG()
    );
}

async function run() {
  let window;
  for (let time = 0; time < 400 && !window; time += 1) {
    [window] = BaseWindow.getAllWindows();
    await sleep(50);
  }
  assert.ok(window, 'the window');
  nativeTheme.themeSource = theme;
  await sleep(3_500);
  window.focus();
  assert.deepEqual(window.getWindowButtonPosition(), { x: 14, y: 20 });
  assert.equal(window.getContentBounds().height, window.getBounds().height);
  if (kind === 'first') {
    await look(window, 'first');
    return;
  }
  const bar = webContents
    .getAllWebContents()
    .find((page) => page.session === session.fromPartition('app-bar'));
  const press = async (where) => {
    await bar.executeJavaScript(
      `[...document.querySelectorAll(${JSON.stringify(where)})].find((one) => one.getClientRects().length).click()`
    );
    await sleep(900);
  };
  const underButton = (name) => menuUnderButton(bar, press, name);
  await press('button[data-app=apps]');
  await underButton('open');
  if (kind.startsWith('full')) {
    await fillScreen(window, true);
    await look(window, 'filled');
    await underButton('filled');
    await press('button[data-press=fold]');
    await look(window, 'filled-folded');
    await underButton('filled-folded');
    await press('button[data-press=fold]');
    await fillScreen(window, false);
    await look(window, 'back');
    return;
  }
  await look(window, 'apps');
  await press('button[data-press=fold]');
  await look(window, 'folded');
  await underButton('folded');
  await press('button[data-press=fold]');
  await press('button[data-app=settings]');
  await sleep(700);
  await look(window, 'settings');
  window.setContentSize(620, 640);
  await sleep(900);
  await look(window, 'settings-narrow');
  window.setContentSize(1100, 760);
  await sleep(500);

  // Each of these can fill the window, as the lock does.
  const { lockPageUrl } = await import('../dist/main/lock/lock-page.js');
  const { offlinePageUrl } = await import('../dist/main/offline.js');
  for (const [name, url] of [
    ['lock', lockPageUrl({ hasTouchId: true, failed: false }, 'en')],
    ['offline', offlinePageUrl('https://tuturuuu.com/', 'en')],
  ]) {
    const page = new WebContentsView();
    window.contentView.addChildView(page);
    page.setBounds({ ...window.getContentBounds(), x: 0, y: 0 });
    await page.webContents.loadURL(url);
    await sleep(300);
    await look(window, name);
    window.contentView.removeChildView(page);
    page.webContents.close();
  }

  // A page of the website, which here is only what the test puts there.
  await press('button[data-app=user]');
  // The app waits for the page to say that it has drawn, which this one never
  // does, and shows it after a limit of its own.
  const isOpen = () =>
    shown(window).some(({ page }) => page.getTitle() === 'Website');
  for (let time = 0; time < 150 && !isOpen(); time += 1) await sleep(100);
  const there = shown(window).map(({ page }) => page.getTitle());
  assert.ok(isOpen(), `the page of the website, not ${there.join(', ')}`);
  await sleep(300);
  await look(window, 'website');
}

/** The menu of the libraries begins a little below its button. It is not shown. */
async function menuUnderButton(bar, press, name) {
  const { popup } = Menu.prototype;
  let asked;
  Menu.prototype.popup = (options) => {
    asked = options;
    options.callback?.();
  };
  await press('button[data-press=library]').finally(() => {
    Menu.prototype.popup = popup;
  });
  const { left, bottom } = await bar.executeJavaScript(
    `(({ left, bottom }) => ({ left, bottom }))(document.querySelector('button[data-press=library]').getBoundingClientRect())`
  );
  const isRight =
    asked &&
    Math.abs(asked.x - left) <= 1 &&
    asked.y - bottom >= 1 &&
    asked.y - bottom <= 7;
  if (!isRight) red += 1;
  say(
    `${isRight ? 'ok   ' : 'RED  '} ${theme} ${kind} ${name}: the menu at ${asked?.x},${asked?.y}, the button until ${left},${bottom}`
  );
}

async function fillScreen(window, full) {
  const done = new Promise((resolve) =>
    window.once(full ? 'enter-full-screen' : 'leave-full-screen', resolve)
  );
  window.setFullScreen(full);
  await done;
  await sleep(900);
  assert.equal(window.isFullScreen(), full);
}

app.whenReady().then(async () => {
  for (const one of [
    session.fromPartition('persist:tuturuuu-desktop'),
    session.defaultSession,
  ])
    one.protocol.handle('https', () => {
      const headers = { 'content-type': 'text/html' };
      return new Response(WEBSITE, { headers });
    });
  let failed = false;
  try {
    await run();
  } catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
  }
  clearTimeout(stop);
  say(red || failed ? `RESULT RED ${red}` : 'RESULT GREEN');
  for (const window of BaseWindow.getAllWindows()) window.destroy();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  app.exit(red || failed ? 1 : 0);
});
void import('../dist/main/main.js');
