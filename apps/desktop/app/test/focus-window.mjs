// Usage: electron test/focus-window.mjs light|dark [folder for pictures], after
// `bun run build` and `bun run build:pages`, on a computer with a screen. It
// starts the whole app with nobody signed in, in a folder that is thrown away,
// and goes through its pages with Tab. Nothing may get a ring, and everything
// has to look different while the keyboard is on it. With more contrast, asked
// for by the system, there is a line as well. No request gets out.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  app,
  BaseWindow,
  nativeTheme,
  session,
  webContents,
  WebContentsView,
} from 'electron';

const theme = process.argv.includes('dark') ? 'dark' : 'light';
const pictures = process.argv.slice(2).find((word) => word.startsWith('/'));
if (pictures) mkdirSync(pictures, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'focus-window-'));
const folder = join(root, 'app');
mkdirSync(folder);
const ITEMS = [
  ...['apps', 'forms', 'notes', 'sheets', 'docs', 'contacts', 'whiteboards'],
  'settings',
];
const pins = ITEMS.filter((item) => item !== 'apps' && item !== 'settings');
writeFileSync(join(folder, 'look.json'), JSON.stringify({ appRows: 'all' }));
writeFileSync(join(folder, 'started'), '');
writeFileSync(
  join(folder, 'bar.json'),
  JSON.stringify({ out: pins, in: pins })
);
app.setPath('userData', folder);
app.commandLine.appendSwitch('user-data-dir', folder);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 150_000);
let red = 0;
const isBar = (page) => page.session === session.fromPartition('app-bar');

/** The uppermost page beside the bar, which is what the person sees. */
function inFront(window) {
  let top = null;
  const walk = (view) => {
    if (top || !view.getVisible()) return;
    const page = view.webContents;
    const { width, height } = view.getBounds();
    if (page && !page.isDestroyed() && width && height && !isBar(page))
      top = page;
    for (const child of [...view.children].reverse()) walk(child);
  };
  walk(window.contentView);
  return top;
}

/** Runs in a page: what has the focus, and every ring on it or around it. */
const LOOK = `(() => {
  const one = document.activeElement;
  if (!one || one === document.body) return null;
  const rings = [];
  for (let part = one, up = 0; part && up < 4; part = part.parentElement, up += 1)
    for (const pseudo of up ? [null] : [null, '::before', '::after']) {
      const style = getComputedStyle(part, pseudo);
      if (pseudo && style.content === 'none') continue;
      if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) rings.push('outline ' + style.outlineWidth);
      // Of a shadow without blur only a line is left. A filled one is no ring.
      if (!up) for (const [, x, y, blur, spread] of style.boxShadow.replace(/(rgba?|oklab|oklch|color)\\([^)]*, 0\\)[^,]*,?/g, '').matchAll(/(-?[\\d.]+)px (-?[\\d.]+)px ([\\d.]+)px (-?[\\d.]+)px/g))
        if (+x === 0 && +y === 0 && +blur === 0 && +spread > 0 && +spread < 100) rings.push('shadow ' + spread);
    }
  // An edge to drag shows a line of its own, and nothing else.
  const line = one.role === 'separator' ? one.firstElementChild : null;
  const edge = line && getComputedStyle(line);
  const hasLine = Boolean(edge) && Math.min(line.offsetWidth, line.offsetHeight) >= 2 && !/^transparent$|, 0\\)$|\\/ 0\\)$/.test(edge.backgroundColor);
  const frame = one.closest('label, [data-focus-frame], [data-field-frame]') ?? one;
  const box = frame.getBoundingClientRect();
  const x = Math.max(0, Math.floor(box.x) - 4), y = Math.max(0, Math.floor(box.y) - 4);
  return {
    name: one.localName + ' "' + (one.getAttribute('aria-label') ?? one.textContent ?? '').trim().slice(0, 40) + '"',
    rings, hasLine, isField: one.matches('input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), textarea, [contenteditable=true]'),
    seen: one.matches(':focus-visible'),
    box: { x, y, width: Math.max(0, Math.min(innerWidth, Math.ceil(box.right) + 4) - x), height: Math.max(0, Math.min(innerHeight, Math.ceil(box.bottom) + 4) - y) },
  };
})()`;

/** How many points differ clearly, and the largest difference. */
function difference(one, other) {
  const [a, b] = [one.toBitmap(), other.toBitmap()];
  if (a.length !== b.length) return { points: 0, most: 0 };
  let points = 0;
  let most = 0;
  for (let at = 0; at < a.length; at += 4) {
    const way = Math.max(
      ...[0, 1, 2].map((part) => Math.abs(a[at + part] - b[at + part]))
    );
    if (way > 8) points += 1;
    if (way > most) most = way;
  }
  return { points, most };
}

function tab(page) {
  for (const type of ['keyDown', 'keyUp'])
    page.sendInputEvent({ type, keyCode: 'Tab' });
}

async function through(page, name, times) {
  page.focus();
  const done = new Set();
  const faults = [];
  let weakest = 255;
  for (let time = 0; time < times; time += 1) {
    tab(page);
    await sleep(170);
    const at = await page.executeJavaScript(LOOK);
    if (!at?.seen || done.has(at.name) || !at.box.width || !at.box.height)
      continue;
    done.add(at.name);
    if (at.rings.length) faults.push(`${at.name} has ${at.rings.join(', ')}`);
    const on = await page.capturePage(at.box);
    // Every place of the sidebar, and one of each page.
    const isSidebar = name === 'sidebar';
    if (pictures && (isSidebar || done.size === Math.min(3, times)))
      writeFileSync(
        join(
          pictures,
          `${theme}-${name}${isSidebar ? `-${done.size}` : ''}.png`
        ),
        (await page.capturePage()).toPNG()
      );
    await page.executeJavaScript(
      'window.last = document.activeElement; last.blur()'
    );
    await sleep(170);
    const { points, most } = difference(on, await page.capturePage(at.box));
    await page.executeJavaScript('last.focus({ focusVisible: true })');
    if (at.isField) continue;
    weakest = Math.min(weakest, most);
    if (points < 20) faults.push(`${at.name} looks the same with the keyboard`);
  }
  if (!done.size) faults.push('Tab reaches nothing');
  // The same place once more, for somebody who asked for more contrast.
  page.debugger.attach();
  const features = [{ name: 'prefers-contrast', value: 'more' }];
  await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features });
  await sleep(100);
  const clear = await page.executeJavaScript(LOOK);
  if (
    clear &&
    !clear.hasLine &&
    !clear.rings.some((ring) => ring === 'outline 2px')
  )
    faults.push(`${clear.name} has no line with more contrast`);
  page.debugger.detach();
  if (faults.length) red += 1;
  say(
    `${faults.length ? 'RED  ' : 'ok   '} ${theme} ${name} (${done.size} reached, weakest change ${weakest})${faults.length ? `: ${faults.join('; ')}` : ''}`
  );
}

/** An app of the Apps page, which has nothing but the tint to show the place. */
async function aTile(page) {
  page.focus();
  tab(page);
  await sleep(170);
  await page.executeJavaScript(
    `document.querySelector('main :is(li > button, [data-app-tile])').focus({ focusVisible: true })`
  );
  await sleep(170);
  const at = await page.executeJavaScript(LOOK);
  const on = await page.capturePage(at.box);
  if (pictures)
    writeFileSync(
      join(pictures, `${theme}-tile.png`),
      (await page.capturePage()).toPNG()
    );
  await page.executeJavaScript('document.activeElement.blur()');
  await sleep(170);
  const { points } = difference(on, await page.capturePage(at.box));
  const isRight = points > 20 && !at.rings.length;
  if (!isRight) red += 1;
  say(
    `${isRight ? 'ok   ' : 'RED  '} ${theme} tile ${at.name} (${points} points, rings: ${at.rings.join(', ') || 'none'})`
  );
}

/** The parts of Home, Tasks and Calendar, whose planner opens only in the released app. */
const THIS_MAC = (
  css
) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Parts</title>
<link rel="stylesheet" href="${css}/this-mac.css"><link rel="stylesheet" href="${css}/more.css">
<body style="padding:24px;overflow:auto"><p><button class="button">Plain</button> <button class="button main">Main</button> <button class="icon" aria-label="Icon"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button></p>
<p><button class="side-row" aria-current="page">Chosen row</button><button class="side-row">Row</button></p>
<div class="add"><input type="text" aria-label="New task"></div><p><input class="field" aria-label="Field"></p>
<p><select class="field" aria-label="List"><option>One</option></select></p><p><input type="checkbox" class="check" aria-label="Done"> <input type="checkbox" class="check" aria-label="Ticked" checked> <input type="checkbox" class="switch" aria-label="Switch" checked></p>
<p><button class="event blue">Event</button></p><p><button class="link">Link</button></p></body></html>`;

/** Parts as the website writes them. Its own rings are here in plain styles. */
const WEBSITE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Website</title><style>
:root { color-scheme: light dark; background: Canvas; color: CanvasText; font: 15px system-ui; }
body { padding: 24px; } p { margin: 0 0 16px; }
button, a, input, .box { padding: 8px 12px; border: 1px solid #8886; border-radius: 8px; background: transparent; color: inherit; --tw-ring-shadow: 0 0 #0000; box-shadow: var(--tw-ring-shadow); }
.bg-primary { background: #4a3aa8; color: #fff; }
.focus-visible\\:ring-2:focus-visible, .peer:focus-visible ~ .peer-focus-visible\\:ring-2, .has-focus-visible\\:ring-2:has(:focus-visible) { --tw-ring-shadow: 0 0 0 3px #28f; box-shadow: var(--tw-ring-shadow); }
.focus-visible\\:outline-2:focus-visible, .has-\\[\\:focus-visible\\]\\:outline-2:has(:focus-visible) { outline: 2px solid #28f; }
.chosen { --tw-ring-shadow: 0 0 0 2px #888; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
</style><p><button class="focus-visible:ring-2 focus-visible:outline-2">Plain</button> <button class="bg-primary focus-visible:ring-2">Main</button> <a href="#a" class="focus-visible:ring-2">Link</a></p>
<p><input aria-label="Field" class="focus-visible:ring-2"></p>
<p><label class="box has-focus-visible:ring-2 has-[:focus-visible]:outline-2"><input type="radio" name="one" class="sr-only" aria-label="Choice"> Choice</label></p>
<p><label><input type="checkbox" class="peer sr-only" aria-label="Switch"><span class="box chosen peer-focus-visible:ring-2">Switch</span></label></p>
<p><input type="checkbox" class="focus-visible:ring-2 focus-visible:outline-2" aria-label="Box"></p></html>`;

async function run() {
  const end = Date.now() + 20_000;
  let window;
  while (Date.now() < end) {
    [window] = BaseWindow.getAllWindows();
    if (window && inFront(window)) break;
    await sleep(50);
  }
  assert.ok(window && inFront(window), 'the window');
  nativeTheme.themeSource = theme;
  await sleep(4_000);
  window.focus();
  const bar = webContents.getAllWebContents().find(isBar);
  const failed = (name) => (error) => {
    red += 1;
    say(`RED   ${theme} ${name} was not looked at: ${error.message}`);
  };
  const open = (item) =>
    bar.executeJavaScript(
      `[...document.querySelectorAll('button[data-app=${item}]')].find((one) => one.getClientRects().length).click()`
    );
  for (const item of ITEMS) {
    await open(item);
    await sleep(1_800);
    await through(inFront(window), item, item === 'settings' ? 14 : 9).catch(
      failed(item)
    );
  }
  await open('apps');
  await sleep(1_200);
  await aTile(inFront(window)).catch(failed('tile'));
  // An app near the top, so that Tab reaches the open one and those beside it.
  await open('forms');
  await sleep(600);
  await through(bar, 'sidebar', 12).catch(failed('sidebar'));

  const small = new WebContentsView();
  window.contentView.addChildView(small);
  small.setBounds({ x: 0, y: 0, width: 900, height: 640 });
  const { offlinePageUrl } = await import('../dist/main/offline.js');
  const { lockPageUrl } = await import('../dist/main/lock/lock-page.js');
  const { WEB_FOCUS } = await import('../dist/main/web-focus.js');
  const parts = join(root, 'parts.html');
  const css = pathToFileURL(
    fileURLToPath(new URL('../assets/this-mac', import.meta.url))
  ).href;
  writeFileSync(parts, THIS_MAC(css));
  for (const [name, url, times] of [
    ['this-mac', pathToFileURL(parts).href, 12],
    ['offline', offlinePageUrl('https://tuturuuu.com/', 'en'), 1],
    ['lock', lockPageUrl({ hasTouchId: true, failed: false }, 'en'), 1],
    ['website', `data:text/html,${encodeURIComponent(WEBSITE)}`, 7],
  ]) {
    await small.webContents.loadURL(url);
    if (name === 'website') await small.webContents.insertCSS(WEB_FOCUS);
    await sleep(300);
    await through(small.webContents, name, times).catch(failed(name));
    if (name !== 'website') continue;
    // The mark of a chosen part is no focus ring, so it stays.
    const mark = await small.webContents.executeJavaScript(
      `document.activeElement.blur(); getComputedStyle(document.querySelector('.chosen')).boxShadow`
    );
    if (!mark.includes('2px')) red += 1;
    say(`${mark.includes('2px') ? 'ok   ' : 'RED  '} ${theme} chosen ${mark}`);
  }
}

app.whenReady().then(async () => {
  for (const one of [
    session.fromPartition('persist:tuturuuu-desktop'),
    session.defaultSession,
  ])
    one.protocol.handle('https', () => new Response(null, { status: 404 }));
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
