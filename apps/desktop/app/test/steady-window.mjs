// Usage: electron test/steady-window.mjs light|dark [mac], after `bun run build` and
// `bun run build:pages`, on a computer with a screen. It starts the whole app
// with a made-up person in a folder that is thrown away, goes from page to page
// by the bar, and writes down in every frame where things are. Nothing may move
// once a page is in front. The websites are made up too: no request gets out.
// With `mac` nobody is signed in, and the apps open their own pages. The planner
// opens in the released app only, so here they have nothing to show from it, and
// Settings says on some pages that their choices could not be loaded.
// The planner's own screens, Home and Tasks, are closed then and not measured.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme, session, webContents } from 'electron';

const theme = process.argv.includes('dark') ? 'dark' : 'light';
const isMac = process.argv.includes('mac');
const root = mkdtempSync(join(tmpdir(), 'steady-window-'));
const folder = join(root, 'app');
mkdirSync(folder);
const ITEMS = isMac
  ? 'apps docs forms sheets slides whiteboards cms storefront lms docs notes contacts forms apps'
  : 'apps settings tasks calendar apps drive mail platform';
const items = ITEMS.split(' ');
// All of them are in the sidebar. These three always are.
const pins = [...new Set(items)].filter(
  (item) => !['apps', 'settings', 'platform'].includes(item)
);
// The sidebar shows all of them, not only the first rows.
writeFileSync(join(folder, 'look.json'), JSON.stringify({ appRows: 'all' }));
// Somebody has started here before.
writeFileSync(join(folder, 'started'), '');
writeFileSync(
  join(folder, 'bar.json'),
  JSON.stringify({ out: pins, in: pins })
);
app.setPath('userData', folder);
app.commandLine.appendSwitch('user-data-dir', folder);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');
// Other windows may lie over this one. It has to draw as often as in front.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 240_000);

/** A page of the website: slow like a real one, and steady by itself. */
async function website({ url }) {
  await sleep(250);
  const { hostname, pathname } = new URL(url);
  if (hostname !== 'tuturuuu.com' || pathname.startsWith('/api'))
    return new Response(null, { status: 404 });
  const [background, ink] =
    theme === 'dark' ? ['#1d1a22', '#fff'] : ['#fffbfa', '#222'];
  return new Response(
    `<!doctype html><title>${pathname}</title><body style="margin:24px;background:${background};color:${ink};font:16px system-ui"><h1>Website ${pathname}</h1><p>Made up.</p>`,
    { headers: { 'content-type': 'text/html; charset=utf-8' } }
  );
}

/** Someone is signed in. The app reads this name and session, nothing else. */
const part = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${part({})}.${part({ sub: 'anna', session_id: 's1', aal: 'aal1' })}.x`;

/** Runs in each page. It keeps a frame only if something in it is different. */
const WATCH = `(() => {
  if (window.steady) return;
  const kept = window.steady = { frames: [], shifts: [] };
  const now = (at) => performance.timeOrigin + at;
  new PerformanceObserver((list) => {
    for (const { startTime, value } of list.getEntries())
      kept.shifts.push({ at: now(startTime), value });
  }).observe({ type: 'layout-shift', buffered: true });
  const KEYS = ['main', '[data-page]', 'h1', 'h2', 'nav', 'aside', 'header', '[data-app-tile]', 'li:last-child', '[role=dialog]', '.pins'];
  /** Where each part of a page in Settings begins, and how high it is. */
  const parts = (page) => Object.fromEntries([...(page?.querySelectorAll('section, [data-page] > *, .settings-row, p, [data-not-loaded]') ?? [])].map((one, at) => {
    const { y, height } = one.getBoundingClientRect();
    return [(one.hasAttribute('data-not-loaded') ? 'kept' : one.localName + (one.role ? '[' + one.role + ']' : '')) + ' ' + at, Math.round(y) + '+' + Math.round(height)];
  }));
  let last = '';
  const look = () => {
    const boxes = {};
    for (const key of KEYS) {
      const all = document.querySelectorAll(key);
      for (const [name, one] of [[key, all[0]], [key + ' last', all[all.length - 1]]]) {
        const box = one?.getBoundingClientRect();
        if (box?.width) boxes[name] = [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 10) / 10);
      }
    }
    const bar = [...document.querySelectorAll('button[data-app]')];
    if (bar.length) boxes.bar = bar.flatMap((one) => { const { x, y, width, height } = one.getBoundingClientRect(); return [x, y, width, height]; });
    const page = document.querySelector('[role=dialog] [data-page]');
    // Only a failure or what is being saved may still be said later, in a place kept free for it.
    const said = [...(page?.querySelectorAll('[role=status]') ?? [])].reduce((all, one) => all + one.textContent.length, 0);
    const frame = { boxes, title: page?.querySelector('h2')?.textContent ?? '', inside: (page?.textContent.length ?? 0) - said, page: parts(page), said: [...(page?.querySelectorAll('[role=status]') ?? [])].map((one) => one.textContent.trim()).filter(Boolean).join(' / '), heading: document.querySelector('h1,h2')?.textContent ?? '', letters: document.body?.textContent.trim().length ?? 0, wide: innerWidth };
    // Whose page it is. A new document says nothing at first.
    frame.shell = document.querySelector('[data-shell]')?.dataset.shell ?? '';
    frame.marked = document.querySelector('[aria-current]')?.dataset.app ?? '';
    const text = JSON.stringify(frame);
    if (text !== last) kept.frames.push({ at: now(performance.now()), ...frame });
    last = text;
    requestAnimationFrame(look);
  };
  look();
})()`;
app.on('web-contents-created', (_event, page) => {
  page.on(
    'dom-ready',
    () => void page.executeJavaScript(WATCH).catch(() => {})
  );
});

const isBar = (page) => page.session === session.fromPartition('app-bar');
/** What the person sees: the uppermost page, and where it and the bar are. */
function seen(window) {
  let bar = null;
  let top = null;
  const walk = (view) => {
    if (!view.getVisible()) return;
    const page = view.webContents;
    if (page && !page.isDestroyed()) {
      const { x, y, width, height } = view.getBounds();
      if (!width || !height) return;
      if (isBar(page)) bar ??= [x, y, width, height];
      else top ??= { page, place: [x, y, width, height] };
    }
    for (const child of [...view.children].reverse()) walk(child);
  };
  walk(window.contentView);
  return { bar, top };
}

let red = 0;
/** The largest way that anything has moved between the first and any later. */
function moved(frames) {
  let most = 0;
  let what = '';
  const first = {};
  for (const { boxes } of frames)
    for (const [key, box] of Object.entries(boxes)) {
      first[key] ??= box;
      const way = Math.max(
        ...box.map((n, at) => Math.abs(n - (first[key][at] ?? 0)))
      );
      if (way > most) [most, what] = [way, key];
    }
  return { most: Math.round(most * 10) / 10, what };
}

async function go(window, item, round) {
  const bar = seen(window);
  assert.ok(bar.bar, 'the bar');
  const contents = webContents.getAllWebContents().find(isBar);
  const at = await contents.executeJavaScript(
    `(() => { const button = [...document.querySelectorAll('button[data-app=${item}]')].find((one) => one.getClientRects().length); button?.scrollIntoView({ block: 'nearest' }); const box = button?.getBoundingClientRect(); return box?.width ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null; })()`
  );
  assert.ok(at, `${item} is in the bar`);
  await sleep(100);
  const begun = Date.now();
  const views = [];
  let last = '';
  const look = () => {
    const { bar: beside, top } = seen(window);
    const text = JSON.stringify([beside, top?.place, top?.page?.id]);
    if (text !== last) views.push({ at: Date.now(), beside, ...top });
    last = text;
  };
  look();
  const timer = setInterval(look, 4);
  press(contents, at);
  await sleep(2_000);
  clearInterval(timer);

  const { page } = views.at(-1);
  const own = !page.getURL().startsWith('https:');
  // From when this page is in front for good.
  let from = views.length - 1;
  while (from > 0 && views[from - 1].page === page) from -= 1;
  const since = Math.max(views[from].at, begun);
  const kept = await page.executeJavaScript('window.steady');
  const earlier = kept.frames.filter(({ at: t }) => t <= since).at(-1);
  const later = kept.frames.filter(({ at: t }) => t > since);
  const all = [...(earlier ? [earlier] : []), ...later];
  // The page before it may stay until this one comes. Settings, and the screens
  // of this Mac, do not say whose page they are.
  const frames = all.filter(
    ({ shell }) => !all.at(-1)?.shell || shell === item
  );
  const end = frames.at(-1);
  assert.ok(end, 'its page never comes');
  const full = frames.find(({ letters }) => letters > 0);
  // An app that stands alone loads as a new document. In the view that is in
  // front already, that is empty until then. It is written down, not a fault.
  const isSameView = from === 0;
  const isNew = own && isSameView && kept.frames[0].at > begun;
  const start = isSameView ? Math.max(since, frames[0].at) : since;
  const empty =
    earlier?.letters && frames[0] === earlier
      ? 0
      : Math.round((full?.at ?? start + 2_000) - start);
  const { most, what } = moved(frames);
  const shifts = kept.shifts.filter(({ at: t }) => t > start);
  const sum = shifts.reduce((all, { value }) => all + value, 0);
  const wrong = frames.find(
    ({ heading }) => heading && heading !== end.heading
  );
  const places = new Set(views.slice(from).map(({ place }) => place.join()));
  const besides = new Set(views.map(({ beside }) => String(beside)));
  const barFrames = (
    await contents.executeJavaScript('window.steady.frames')
  ).filter((_frame, index, all) => (all[index + 1]?.at ?? Infinity) >= begun);
  const barWay = moved(barFrames);
  const mark = barFrames.find(({ marked }) => marked === item);
  const marked = mark ? Math.max(0, Math.round(mark.at - begun)) : null;
  const settled = kept.frames.at(-1).at - since;

  const faults = [
    marked === null && 'the bar never marks it',
    marked > 50 && `marked only after ${marked} ms`,
    besides.size > 1 && 'the bar changes its place',
    places.size > 1 && `the page has ${places.size} places`,
    barWay.most > 0 && `inside the bar ${barWay.what} moves ${barWay.most}`,
    own && empty > 0 && `empty for ${empty} ms`,
    own && wrong && `shows "${wrong.heading}" first`,
    own && most > 0 && `${what} moves ${most}`,
    own && sum > 0 && `layout shift ${sum.toFixed(4)}`,
  ].filter(Boolean);
  if (faults.length) red += 1;
  say(
    `${faults.length ? 'RED  ' : 'ok   '} ${theme} ${round} ${item} (${own ? 'own' : 'web'}, "${end?.heading}", marked after ${marked} ms, in front after ${since - begun} ms, last change ${Math.max(0, Math.round(settled))} ms later${isNew && full ? `, a new document, with its first text after ${Math.round(full.at - begun)} ms` : ''})${faults.length ? `: ${faults.join('; ')}` : ''}`
  );
}

/** From one page of Settings to another, by its list. */
async function turn(window, index, round) {
  const { page } = seen(window).top;
  const begun = Date.now();
  const before = await page.executeJavaScript(
    `(() => { const title = document.querySelector('[role=dialog] [data-page] h2')?.textContent; document.querySelectorAll('.settings-shell-item')[${index}].click(); return title; })()`
  );
  await sleep(600);
  const kept = await page.executeJavaScript('window.steady');
  const frames = kept.frames.filter(({ at }) => at > begun);
  const from = frames.findIndex(({ title }) => title !== before);
  assert.ok(from >= 0, `page ${index} of Settings opens`);
  const later = frames.slice(from);
  const end = later.at(-1);
  const own = later.map(({ boxes }) => ({
    boxes: { '[data-page]': boxes['[data-page]'] ?? [0, 0, 0, 0] },
  }));
  const { most } = moved(own);
  // Where each part begins and how high it is, at first and in the end. A line
  // may fill with its message, but only if it was empty and stays where it was
  // in the place kept free for it. All else on the page stands still.
  const changes = Object.entries(end.page).filter(
    ([name, at]) => later[0].page[name] !== at
  );
  const place =
    end.page[Object.keys(end.page).find((name) => name.startsWith('kept '))];
  const isFilling = ([name, at]) => {
    if (!name.startsWith('p[status] ') || !place) return false;
    const [top, height] = place.split('+').map(Number);
    const [y, high] = at.split('+').map(Number);
    return (
      later[0].page[name]?.endsWith('+0') &&
      y >= top &&
      y + high <= top + height
    );
  };
  const named = ([name, at]) => `${name} from ${later[0].page[name]} to ${at}`;
  const ways = changes.filter((one) => !isFilling(one)).map(named);
  const fills = changes.filter(isFilling).map(named);
  const faults = [
    most > 0 && `the page moves ${most}`,
    ways.length > 0 && `on it moves ${ways.join(', ')}`,
    later[0].inside !== end.inside && 'its text comes later',
  ].filter(Boolean);
  if (faults.length) red += 1;
  say(
    `${faults.length ? 'RED  ' : 'ok   '} ${theme} ${round} Settings, "${end.title}" (there after ${Math.round(later[0].at - begun)} ms${fills.length ? `, a message fills ${fills.join(', ')}: "${end.said}"` : ''})${faults.length ? `: ${faults.join('; ')}` : ''}`
  );
}

const press = (contents, at) => {
  for (const type of ['mouseDown', 'mouseUp'])
    contents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
};

async function run() {
  await sleep(100);
  const end = Date.now() + 20_000;
  let window;
  while (Date.now() < end) {
    [window] = BaseWindow.getAllWindows();
    if (window && seen(window).top && seen(window).bar) break;
    await sleep(50);
  }
  assert.ok(window && seen(window).bar, 'the window');
  nativeTheme.themeSource = theme;
  // Long enough for the apps that load ahead.
  await sleep(6_000);
  const all = app.getAppMetrics();
  const used = all.reduce((sum, { memory }) => sum + memory.workingSetSize, 0);
  say(
    `ok    ${theme} before the first click: ${all.length} processes, ${Math.round(used / 1024)} MB`
  );
  const measured = async (round, name, act) =>
    act().catch((error) => {
      red += 1;
      say(`RED   ${theme} ${round} ${name} was not measured: ${error.message}`);
    });
  for (const round of ['cold', 'warm'])
    for (const item of items) {
      await measured(round, item, () => go(window, item, round));
      if (item !== 'settings') continue;
      const page = seen(window).top?.page;
      const count = await page.executeJavaScript(
        `document.querySelectorAll('.settings-shell-item').length`
      );
      // The first one is open already, so it comes last.
      for (let at = 1; at <= count; at += 1)
        await measured(round, `page ${at} of Settings`, () =>
          turn(window, at % count, round)
        );
    }
}

// Before the app's own start, which waits for the same moment.
app.whenReady().then(async () => {
  const web = session.fromPartition('persist:tuturuuu-desktop');
  for (const one of [web, session.defaultSession])
    one.protocol.handle('https', website);
  if (!isMac)
    await web.cookies.set({
      url: 'https://tuturuuu.com/',
      name: 'sb-abc-auth-token',
      value: `base64-${part({ access_token: token })}`,
      domain: '.tuturuuu.com',
      secure: true,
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
