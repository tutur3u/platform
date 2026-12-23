import { afterEach, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkout } from '../src/cli-instance';

const { read, fit, plan, windowState } = createRequire(import.meta.url)('../desktop/window.cjs');
const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function folder() {
  const made = mkdtempSync(join(tmpdir(), 'lumen-window-'));
  folders.push(made);
  return made;
}

const laptop = { x: 0, y: 25, width: 1440, height: 800 };
const second = { x: 1440, y: -200, width: 2560, height: 1400 };
const bounds = { x: 100, y: 80, width: 900, height: 600 };
const usual = { open: 'last', bounds: null, maximized: false, fullscreen: false, minimized: false, restarted: 0 };

/** A window that changes form at once, as the real one does after its animation. */
class FakeWindow extends EventEmitter {
  calls: string[] = [];
  form = { minimized: false, maximized: false, fullscreen: false };
  frame = { ...bounds };
  isDestroyed = () => false;
  shown = true;
  isVisible = () => this.shown;
  isMinimized = () => this.form.minimized;
  isMaximized = () => this.form.maximized;
  isFullScreen = () => this.form.fullscreen;
  getBounds = () => ({ ...this.frame });
  show() { this.calls.push('show'); }
  showInactive() { this.calls.push('show without focus'); }
  focus() { this.calls.push('focus'); }
  minimize() { this.calls.push('minimize'); this.form.minimized = true; }
  restore() { this.calls.push('restore'); this.form.minimized = false; this.emit('restore'); }
  maximize() { this.calls.push('maximize'); this.form.maximized = true; this.frame = { ...laptop }; }
  setFullScreen() { this.calls.push('fullscreen'); this.form.fullscreen = true; this.frame = { x: 0, y: 0, width: 1440, height: 900 }; }
}
function opened(file: string, options = {}) {
  const win = new FakeWindow();
  const state = windowState(file, [laptop], options);
  state.watch(win);
  return { win, state };
}
const kept = (value: object) => {
  const file = join(folder(), 'window.json');
  writeFileSync(file, JSON.stringify(value));
  return file;
};

test('a missing or damaged file opens Lumen as usual', () => {
  const file = join(folder(), 'window.json');
  expect(read(file)).toEqual(usual);
  for (const text of ['', '{', 'null', '[]', '7', '"x"', '{"open":"sideways","bounds":{"x":1},"maximized":"yes","fullscreen":1}',
    '{"bounds":{"x":0,"y":0,"width":1,"height":1}}', '{"bounds":{"x":0,"y":1e99,"width":900,"height":600}}', '{"bounds":{"x":"0","y":0,"width":900,"height":600}}']) {
    writeFileSync(file, text);
    expect([text, read(file)]).toEqual([text, usual]);
  }
  expect(fit(null, [laptop])).toEqual({ width: 1280, height: 800 });
  expect(fit(null, [second])).toEqual({ width: 1280, height: 850 });
  const none = { x: 0, y: 0, width: 0, height: 0 };
  expect(fit(bounds, [none])).toEqual({ width: 1280, height: 850 });
  expect(fit(bounds, [none, laptop])).toEqual(bounds);
});

test('the window opens fully visible on a screen that exists', () => {
  expect(fit(bounds, [laptop, second])).toEqual(bounds);
  const far = { x: 2000, y: 100, width: 2000, height: 1200 };
  expect(fit(far, [laptop, second])).toEqual({ x: 2000, y: 0, width: 2000, height: 1200 });
  // Its screen is gone: in the middle of the main one, and no larger than it.
  expect(fit(far, [laptop])).toEqual({ x: 0, y: 25, width: 1440, height: 800 });
  expect(fit({ x: 3000, y: 100, width: 1000, height: 600 }, [laptop])).toEqual({ x: 220, y: 125, width: 1000, height: 600 });
  // Partly outside, and on two screens at once: the one with more of it.
  expect(fit({ x: -300, y: 700, width: 900, height: 600 }, [laptop])).toEqual({ x: 0, y: 225, width: 900, height: 600 });
  expect(fit({ x: 1300, y: 100, width: 900, height: 600 }, [laptop, second])).toEqual({ x: 1440, y: 100, width: 900, height: 600 });
});

test('each choice has its form, and minimized keeps the last one for later', () => {
  const last = { maximized: true, fullscreen: true };
  const forms = Object.fromEntries(['last', 'normal', 'maximized', 'fullscreen', 'minimized'].map((open) => [open, plan({ open, ...last })]));
  expect(forms).toEqual({
    last: { minimized: false, ...last }, minimized: { minimized: true, ...last },
    normal: { minimized: false, maximized: false, fullscreen: false },
    maximized: { minimized: false, maximized: true, fullscreen: false },
    fullscreen: { minimized: false, maximized: false, fullscreen: true },
  });
});

test('size and form come back, and the normal size stays apart from the others', () => {
  const file = join(folder(), 'window.json');
  const first = opened(file);
  first.state.show();
  expect(first.win.calls).toEqual(['show']);
  first.win.maximize();
  first.state.save();
  // Maximized before the normal size was ever written: there is none to keep yet.
  expect(read(file)).toEqual({ ...usual, maximized: true });
  first.win.form.maximized = false;
  first.win.frame = { ...bounds };
  first.state.save();
  first.win.maximize();
  first.state.save();
  first.win.setFullScreen();
  first.state.save();
  expect(read(file)).toEqual({ ...usual, bounds, maximized: true, fullscreen: true });

  const next = opened(file);
  expect(next.state.bounds()).toEqual(bounds);
  next.state.show();
  expect(next.win.calls).toEqual(['maximize', 'show', 'fullscreen']);
  next.state.save();
  expect(read(file).bounds).toEqual(bounds);
});

test('Lumen opened minimized comes forward when asked, in its last form', () => {
  const file = kept({ open: 'minimized', bounds, maximized: false, fullscreen: true });
  const { win, state } = opened(file);
  // A click on the Dock icon before the page is there shows nothing yet.
  state.activate();
  state.show();
  expect(win.calls).toEqual(['minimize']);
  // Quitting while it never came forward does not forget the form.
  state.save();
  expect(read(file)).toEqual({ ...usual, open: 'minimized', bounds, fullscreen: true, minimized: true });
  state.activate();
  expect(win.calls).toEqual(['minimize', 'restore', 'fullscreen', 'show', 'focus']);
  state.activate();
  expect(win.calls).toHaveLength(5);
});

test('a second start before the page is ready shows nothing early, and then opens in front', () => {
  const { win, state } = opened(kept({ open: 'minimized', bounds }));
  state.forward();
  expect(win.calls).toEqual([]);
  state.show();
  expect(win.calls).toEqual(['show']);
});

test('after an update Lumen comes back as it was, whatever the choice says, and takes no focus', () => {
  const now = () => 1_000_000_000;
  const file = kept({ open: 'fullscreen', bounds, maximized: true });
  const before = opened(file, { now });
  before.state.show();
  before.win.form = { minimized: false, maximized: true, fullscreen: false };
  before.state.save(true);
  const after = opened(file, { now });
  after.state.show();
  expect(after.win.calls).toEqual(['maximize', 'show without focus']);
  // Only that one start. And a restart that never came does not count for the next day.
  after.state.save();
  for (const [value, options] of [[read(file), { now }], [{ ...read(file), restarted: now() - 3_600_000 }, { now }], [{ ...read(file), restarted: now() + 5000 }, { now }]] as const) {
    const next = opened(kept(value), options);
    next.state.show();
    expect(next.win.calls).toEqual(['show', 'fullscreen']);
  }
  // The other updater says itself that it opened Lumen.
  const told = opened(file, { now, updating: true });
  told.state.show();
  expect(told.win.calls).toEqual(['maximize', 'show without focus']);
  // Someone who opens Lumen meanwhile gets it in front.
  const wanted = opened(file, { now, updating: true });
  wanted.state.forward();
  wanted.state.show();
  expect(wanted.win.calls).toEqual(['maximize', 'show']);
});

test('after an update full screen waits until the person comes back, because it would take the focus', () => {
  const file = kept({ ...usual, bounds, fullscreen: true });
  // Two updates in a row while nobody looks: the form is still known.
  for (let turn = 0; turn < 2; turn++) {
    const quiet = opened(file, { updating: true });
    quiet.state.show();
    expect(quiet.win.calls).toEqual(['show without focus']);
    quiet.state.save(true);
    expect(read(file)).toMatchObject({ bounds, fullscreen: true });
  }
  const { win, state } = opened(file, { updating: true });
  state.show();
  win.emit('focus');
  win.emit('focus');
  expect(win.calls).toEqual(['show without focus', 'fullscreen']);
  win.form.fullscreen = false;
  win.frame = { ...bounds };
  state.save();
  expect(read(file)).toMatchObject({ bounds, fullscreen: false });
});

test('a focus that comes while the window is being shown is not missed', () => {
  const { win, state } = opened(kept({ ...usual, bounds, fullscreen: true }), { updating: true });
  win.showInactive = () => { win.calls.push('show without focus'); win.emit('focus'); };
  state.show();
  expect(win.calls).toEqual(['show without focus', 'fullscreen']);
  // Left again, it does not jump back at a later moment.
  win.form.fullscreen = false;
  win.emit('focus');
  expect(win.form.fullscreen).toBe(false);
});

test('minimized while full screen waits, it still comes back in full screen, also after one more update', () => {
  const file = kept({ ...usual, bounds, fullscreen: true });
  const first = opened(file, { updating: true });
  first.state.show();
  first.win.minimize();
  first.state.save(true);
  expect(read(file)).toMatchObject({ bounds, fullscreen: true, minimized: true });
  const next = opened(file);
  next.state.show();
  expect(next.win.calls).toEqual(['minimize']);
  for (const { win, state } of [first, next]) {
    win.focus = () => { win.emit('focus'); };
    state.activate();
    expect(win.calls.filter((call) => call === 'fullscreen')).toHaveLength(1);
  }
});

test('a minimized or hidden Lumen is minimized again after an update, but not after an ordinary start', () => {
  for (const hidden of [false, true]) {
    const file = kept({ ...usual, bounds });
    const before = opened(file, { hidden: () => hidden });
    before.state.show();
    if (!hidden) before.win.minimize();
    before.state.save(true);
    const after = opened(file);
    after.state.show();
    expect(after.win.calls).toEqual(['minimize']);
    before.state.save();
    const ordinary = opened(file);
    ordinary.state.show();
    expect(ordinary.win.calls).toEqual(['show']);
  }
});

test('a click on the Dock icon brings back a minimized or hidden window, and leaves one that is open alone', () => {
  for (const [away, calls] of [['minimize', ['minimize', 'restore', 'show', 'focus']], ['hide', ['show', 'focus']], ['', []]] as const) {
    const { win, state } = opened(kept({ ...usual, bounds }));
    state.show();
    win.calls = [];
    if (away === 'minimize') win.minimize();
    if (away === 'hide') win.shown = false;
    state.activate();
    expect(win.calls).toEqual([...calls]);
  }
});

test('a choice is kept with the place, and one that cannot be saved is not taken', () => {
  const home = folder();
  const file = join(home, 'window.json');
  const { win, state } = opened(file);
  state.show();
  expect(state.choice()).toBe('last');
  expect(state.choose('maximized')).toBe('maximized');
  expect(read(file)).toEqual({ ...usual, open: 'maximized', bounds });
  expect(() => state.choose('sideways')).toThrow('Invalid preference');
  // A folder in the way of the file: nothing can be written there.
  rmSync(file);
  mkdirSync(join(file, 'in the way'), { recursive: true });
  expect(() => state.choose('normal')).toThrow();
  expect(state.choice()).toBe('maximized');
  win.frame.width = 1000;
  expect(() => state.save()).not.toThrow();
  expect(opened(file).state.bounds()).toEqual({ width: 1280, height: 800 });
  expect(readdirSync(home)).toEqual(['window.json']);
});

test('the installed app holds every file its shell asks for', () => {
  const desktop = join(checkout, 'desktop');
  const listed = [...readFileSync(join(checkout, 'release/package-mac.mjs'), 'utf8').matchAll(/'([\w-]+\.cjs)'/g)].map((found) => found[1]!);
  expect(listed).toContain('window.cjs');
  // `native.cjs` is only for a development copy.
  const asked = listed.flatMap((name) => [...readFileSync(join(desktop, name), 'utf8').matchAll(/'\.\/([\w-]+\.cjs)'/g)].map((found) => found[1]!));
  expect(asked.filter((name) => !listed.includes(name) && name !== 'native.cjs')).toEqual([]);
  for (const name of listed) expect(existsSync(join(desktop, name))).toBe(true);
});
