import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { webFrame } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});

const { ipcRenderer } = await import('./fake-electron.ts');
const require = createRequire(import.meta.url);

/** Loads the preload script as Electron does for a new page. */
function openPage(
  visibilityState: 'hidden' | 'visible',
  address = 'https://tuturuuu.com/finance/personal'
) {
  const listeners = new Set<() => void>();
  const frames = new Map<number, (time: number) => void>();
  const document = {
    visibilityState,
    documentElement: null,
    addEventListener: (_name: string, run: () => void) => listeners.add(run),
    removeEventListener: (_name: string, run: () => void) =>
      listeners.delete(run),
  };
  const window = {
    // Chromium calls back only while the page is visible.
    requestAnimationFrame(run: (time: number) => void) {
      frames.set(frames.size + 1, run);
      return frames.size;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
  };
  class Watcher {
    observe() {}
    disconnect() {}
  }
  Object.assign(globalThis, {
    document,
    window,
    location: new URL(address),
    MutationObserver: Watcher,
    PerformanceObserver: Watcher,
  });
  const file = require.resolve('../src/preload/preload.cts');
  delete require.cache[file];
  require(file);
  const turn = (state: 'hidden' | 'visible') => {
    document.visibilityState = state;
    for (const run of [...listeners]) run();
  };
  return { frames, turn, window };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 60));

test('a page loading ahead finishes its content while nobody sees it', async () => {
  const { frames, turn, window } = openPage('hidden');
  const calls: string[] = [];
  const draw = (name: string) =>
    window.requestAnimationFrame((time) => {
      assert.equal(typeof time, 'number');
      calls.push(name);
    });
  draw('content');
  const id = draw('dropped');
  assert.ok(id < 0);
  window.cancelAnimationFrame(id);
  assert.deepEqual(calls, []);
  await soon();
  assert.deepEqual(calls, ['content']);
  assert.equal(frames.size, 0);

  // Once seen, it draws like any other page, also when it is behind again.
  turn('visible');
  const real = draw('seen');
  assert.ok(real > 0);
  turn('hidden');
  draw('behind');
  await soon();
  assert.equal(frames.size, 2);
  assert.deepEqual(calls, ['content']);
  window.cancelAnimationFrame(real);
  assert.equal(frames.size, 1);
});

test('an endless animation in a page loading ahead is slowed down', async () => {
  const { turn, window } = openPage('hidden');
  let rounds = 0;
  const again = () => {
    rounds += 1;
    window.requestAnimationFrame(again);
  };
  window.requestAnimationFrame(again);
  await new Promise((resolve) => setTimeout(resolve, 160));
  turn('visible');
  // Without a pause it would run more than a hundred times.
  assert.ok(rounds >= 1 && rounds <= 11, String(rounds));
});

test('a page in front keeps the drawing of the browser', () => {
  const { window } = openPage('visible');
  assert.match(window.requestAnimationFrame.toString(), /frames\.set/);
});

test('the hidden switcher has the name that the website gives it', () => {
  webFrame.css.length = 0;
  openPage('visible');
  const [css = '', ...more] = webFrame.css;
  assert.equal(more.length, 0);
  assert.equal(
    css,
    ":root[data-desktop-shell~='library'] [data-sidebar-workspace-select] { display: none !important; }"
  );
  const section = new URL(
    '../../../../packages/ui/src/components/ui/custom/satellite-workspace-section.tsx',
    import.meta.url
  );
  assert.match(
    readFileSync(section, 'utf8'),
    /\sdata-sidebar-workspace-select\s/
  );
});

test('a page says whether somebody sees it', () => {
  const told = () => {
    const last = ipcRenderer.sent.at(-1);
    assert.equal(last?.[0], 'page:seen');
    return last?.[1];
  };
  const { turn } = openPage('hidden');
  assert.equal(told(), false);
  turn('visible');
  assert.equal(told(), true);
  turn('hidden');
  assert.equal(told(), false);
  openPage('visible');
  assert.equal(told(), true);
  // What the app shows without the internet is no page of the website.
  openPage('visible', 'data:text/html,offline');
  assert.equal(told(), false);
});
