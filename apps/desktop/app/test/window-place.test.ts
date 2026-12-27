import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fitPlace, readPlace, WindowPlace } from '../src/main/window-place.ts';

const MAIN = { x: 0, y: 25, width: 1440, height: 875 };
const SECOND = { x: 1440, y: 0, width: 1920, height: 1080 };
const PLACE = { x: 1500, y: 40, width: 900, height: 700 };

class FakeWindow extends EventEmitter {
  bounds = { x: 80, y: 80, width: 1280, height: 860 };
  form = 'normal';
  done: string[] = [];
  getBounds = () => this.bounds;
  setBounds(bounds: typeof this.bounds) {
    this.bounds = bounds;
    this.done.push('bounds');
  }
  isDestroyed = () => false;
  isMinimized = () => this.form === 'minimized';
  isMaximized = () => this.form === 'maximized';
  isFullScreen = () => this.form === 'fullscreen';
  minimize = () => this.#become('minimized');
  maximize = () => this.#become('maximized');
  setFullScreen = () => this.#become('fullscreen');
  #become(form: string) {
    this.form = form;
    this.done.push(form);
  }
}

function aPlace(t: test.TestContext, kept?: object | string) {
  const folder = mkdtempSync(join(tmpdir(), 'window-place-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'window.json');
  if (kept)
    writeFileSync(file, typeof kept === 'string' ? kept : JSON.stringify(kept));
  const window = new FakeWindow();
  const place = new WindowPlace(file, () => [MAIN, SECOND]);
  const take = () =>
    place.take(window as unknown as Parameters<typeof place.take>[0]);
  return { file, folder, place, take, window };
}

test('the first time the window opens as it always did', (t) => {
  const { file, take, window, place } = aPlace(t);
  take();
  assert.deepEqual(window.done, []);
  assert.equal(place.opening(), 'last');
  window.emit('close');
  assert.deepEqual(readPlace(file).bounds, window.bounds);
  assert.equal(
    statSync(file).mode & 0o777,
    process.platform === 'win32' ? 0o666 : 0o600
  );
});

test('it opens as the person chose', (t) => {
  for (const [kept, done] of [
    [{ open: 'last' }, []],
    [{ open: 'last', bounds: PLACE }, ['bounds']],
    [{ open: 'last', maximized: true }, ['maximized']],
    [{ open: 'last', fullscreen: true }, ['fullscreen']],
    [{ open: 'normal', maximized: true, bounds: PLACE }, ['bounds']],
    [{ open: 'maximized' }, ['maximized']],
    [{ open: 'fullscreen' }, ['fullscreen']],
  ] as const) {
    const { take, window } = aPlace(t, kept);
    take();
    assert.deepEqual(window.done, done, JSON.stringify(kept));
  }
  const { take, window } = aPlace(t, { open: 'minimized', maximized: true });
  take();
  assert.deepEqual(window.done, ['minimized']);
  window.form = 'normal';
  window.emit('restore');
  assert.deepEqual(window.done, ['minimized', 'maximized']);
});

test('the normal size stays the one to go back to', (t) => {
  const { file, take, window } = aPlace(t, { bounds: PLACE });
  take();
  window.maximize();
  window.bounds = { ...MAIN };
  window.emit('close');
  assert.deepEqual(readPlace(file), {
    open: 'last',
    bounds: PLACE,
    maximized: true,
    fullscreen: false,
  });
  window.setFullScreen();
  window.emit('close');
  assert.equal(readPlace(file).fullscreen, true);
  // Out of sight it keeps the form it had.
  window.minimize();
  window.emit('close');
  assert.equal(readPlace(file).fullscreen, true);
});

test('a choice is kept at once, and only a known one', (t) => {
  const { file, folder, place, take } = aPlace(t);
  take();
  assert.equal(place.opening('maximized'), 'maximized');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).open, 'maximized');
  for (const odd of ['odd', null, 1, {}, ['last']])
    assert.throws(() => place.opening(odd), /Invalid preference/);
  assert.equal(place.opening(), 'maximized');
  assert.deepEqual(readdirSync(folder), ['window.json']);
  // One that can't be kept is not said to be.
  rmSync(folder, { recursive: true });
  assert.throws(() => place.opening('normal'));
  assert.equal(place.opening(), 'maximized');
  assert.equal(existsSync(folder), false);
});

test('a damaged file counts as none', (t) => {
  for (const kept of [
    '{',
    'null',
    '[]',
    { open: 'odd', bounds: { x: 0, y: 0, width: 5, height: 5 } },
    { bounds: { x: '0', y: 0, width: 500, height: 500 } },
    { bounds: { x: 1e9, y: 0, width: 500, height: 500 }, maximized: 1 },
  ])
    assert.deepEqual(readPlace(aPlace(t, kept).file), {
      open: 'last',
      bounds: null,
      maximized: false,
      fullscreen: false,
    });
});

test('all of it is on a screen that is there', () => {
  assert.deepEqual(fitPlace(PLACE, [MAIN, SECOND]), PLACE);
  // The second screen is gone.
  assert.deepEqual(fitPlace(PLACE, [MAIN]), {
    x: 270,
    y: 113,
    width: 900,
    height: 700,
  });
  assert.deepEqual(
    fitPlace({ x: -300, y: 500, width: 2000, height: 700 }, [MAIN]),
    { x: 0, y: 200, width: 1440, height: 700 }
  );
  assert.equal(fitPlace(PLACE, []), null);
  assert.equal(fitPlace(PLACE, [{ x: 0, y: 0, width: 0, height: 0 }]), null);
});
