import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { barPageUrl } from '../src/main/app-bar.ts';
import { stringsFor } from '../src/main/strings.ts';
// It brings the stand-in for Electron.
import './window-help.ts';

const { LOGO } = await import('../src/main/libraries/icons.ts');

const SCRIPT = new URL('../src/preload/bar.cts', import.meta.url);
const START = "import { ipcRenderer } from 'electron';";
const text = readFileSync(SCRIPT, 'utf8');
assert.ok(text.startsWith(START));
const CODE = stripTypeScriptTypes(text.slice(START.length));
const pageOf = (locale: string) =>
  decodeURIComponent(barPageUrl(stringsFor(locale), locale, false));

/** The hint that the sidebar's own script asks for with a button under the pointer. */
function hintOf(press: string, name: string, isCut = false) {
  const span = {
    ...{ textContent: name, offsetParent: {} },
    ...{ scrollWidth: isCut ? 9 : 1, clientWidth: 1 },
  };
  const at = { x: 8, y: 20, width: 28, height: 28 };
  let hint: unknown = null;
  class Element {
    title = '';
    dataset = { press };
    // The search has its name only for a screen reader.
    ariaLabel = press === 'search' ? name : null;
    closest = (selector: string) => (selector === 'button' ? this : null);
    querySelectorAll = () => (press === 'search' ? [] : [span]);
    matches = () => false;
    getBoundingClientRect = () => ({ toJSON: () => at });
  }
  const button = new Element();
  let hear: (event: null, state: object) => void = () => assert.fail();
  let point: (event: object) => void = () => assert.fail();
  runInNewContext(CODE, {
    Element,
    ipcRenderer: {
      send: (channel: string, text: unknown, place: unknown) => {
        if (channel !== 'bar:hint') return;
        hint = text;
        if (text !== null) assert.equal(place, at);
      },
      on: (channel: string, run: typeof hear) => {
        if (channel === 'bar:state') hear = run;
      },
    },
    addEventListener: (type: string, run: typeof point) => {
      if (type === 'pointerover') point = run;
    },
    document: {
      documentElement: { style: {}, dataset: {} },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  });
  return (folded: boolean) => {
    hear(null, { active: null, look: {}, folded });
    point({ target: button });
    assert.equal(button.title, '');
    return hint ?? '';
  };
}

/** The row of the person, as the sidebar's own script draws it. */
function aRow(locale: string) {
  const [, you, unread] =
    / data-you="([^"]*)" data-unread="([^"]*)"/.exec(pageOf(locale)) ?? [];
  const initials = { textContent: '' };
  const name = { textContent: '' };
  const count = { textContent: '' };
  const row = {
    children: [{ firstElementChild: initials }, name, count],
    dataset: { you, unread },
    ariaLabel: '',
  };
  let hear: (event: null, state: object) => void = () => assert.fail();
  runInNewContext(CODE, {
    ipcRenderer: {
      on: (channel: string, run: typeof hear) => {
        if (channel === 'bar:state') hear = run;
      },
    },
    addEventListener: () => {},
    document: {
      documentElement: { style: {}, dataset: {} },
      querySelector: (wanted: string) =>
        wanted === '[data-profile]' ? row : null,
      querySelectorAll: () => [],
    },
  });
  return (profile: object) => {
    hear(null, { active: null, look: {}, folded: false, profile });
    return {
      initials: initials.textContent,
      name: name.textContent,
      count: count.textContent,
      label: row.ariaLabel,
    };
  };
}

test('the row says whose account it is before the name is known', () => {
  for (const [locale, you, unread] of [
    ['en', 'Your account', 'unread'],
    ['vi', 'Tài khoản của bạn', 'chưa đọc'],
  ] as const) {
    const draw = aRow(locale);
    const nobody = { name: '', initials: '', badge: '' };
    const unknown = { initials: '', name: you, count: '', label: you };
    assert.deepEqual(draw(nobody), unknown);
    const name = 'Mai Anh';
    assert.deepEqual(draw({ name, initials: 'MA', badge: '3' }), {
      ...{ initials: 'MA', name, count: '3' },
      label: `${name}, 3 ${unread}`,
    });
    assert.deepEqual(draw(nobody), unknown);
  }
});

test('the row has a person until there are initials, and opens a menu', () => {
  const page = pageOf('en');
  const [row = ''] = /<button[^>]* data-profile.*?<\/button>/s.exec(page) ?? [];
  assert.match(row, /<i class="face"><em><\/em><svg.*<\/svg><img alt=""><\/i>/);
  assert.match(row, / aria-haspopup="menu"/);
  const [, hidden] = /\n([^\n]*\.face em:empty[^\n]*)\n/.exec(page) ?? [];
  assert.equal(
    hidden,
    '.face em:empty, .face em:not(:empty) + svg { display: none; }'
  );
});

test('the picture of a workspace is only ever one that holds itself', () => {
  let src: string | null = null;
  const image = {
    setAttribute: (name: string, value: string) => {
      assert.equal(name, 'src');
      src = value;
    },
    removeAttribute: () => {
      src = null;
    },
  };
  let hear: (event: null, state: object) => void = () => assert.fail();
  runInNewContext(CODE, {
    ipcRenderer: {
      on: (channel: string, run: typeof hear) => {
        if (channel === 'bar:state') hear = run;
      },
    },
    addEventListener: () => {},
    document: {
      documentElement: { style: {}, dataset: {} },
      querySelector: (wanted: string) =>
        wanted === '.library img' ? image : null,
      querySelectorAll: () => [],
    },
  });
  const own = 'data:image/png;base64,AB+/=';
  for (const folded of [false, true]) {
    const draw = (picture: string) => {
      hear(null, { active: null, look: {}, folded, picture });
      return src;
    };
    for (const picture of [own, LOGO]) assert.equal(draw(picture), picture);
    for (const bad of [
      ...['', 'https://example.com/a.png', 'file:///a.png'],
      ...['data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA'],
      ...['javascript:alert(1)', `x ${own}`, `${own}"`],
    ]) {
      assert.equal(draw(own), own);
      assert.equal(draw(bad), null, bad);
    }
  }
});

test('folded, a button says its name and its key', () => {
  const search = hintOf('search', 'Search');
  assert.deepEqual([search(false), search(true)], ['Search ⌘K', 'Search ⌘K']);
  const library = hintOf('library', 'Anna');
  assert.deepEqual([library(false), library(true)], ['', 'Anna']);
  // Open, a name says itself, unless only its beginning has room.
  const long = hintOf('library', 'Anna', true);
  assert.deepEqual([long(false), long(true)], ['Anna', 'Anna']);
});

test('the grip reports unclamped logical pixels and cancels without saving', () => {
  for (const scale of [1, 1.3]) {
    type Listener = (e: Record<string, unknown>) => void;
    const listeners = new Map<string, Listener>();
    const bind = (prefix: string) => (name: string, fn: Listener) =>
      listeners.set(prefix + name, fn);
    let held = false;
    const root = {
      style: {},
      dataset: {},
      addEventListener: bind('root:'),
      setPointerCapture() {
        held = true;
      },
      hasPointerCapture: () => held,
      releasePointerCapture() {
        held = false;
      },
    };
    const grip = { addEventListener: bind('grip:'), setAttribute() {} };
    const sent: unknown[][] = [];
    runInNewContext(CODE + '\nstate = { width: 256 };', {
      ipcRenderer: { on() {}, send: (...args: unknown[]) => sent.push(args) },
      document: {
        documentElement: root,
        querySelector: (s: string) => (s === '.grip' ? grip : null),
        querySelectorAll: () => [],
      },
      addEventListener: bind('window:'),
      getComputedStyle: () => ({ fontSize: String(16 * scale) + 'px' }),
    });
    // The preload receives the same width at each text size.
    const emit = (name: string, more = {}) =>
      listeners.get(name)!({ pointerId: 5, button: 0, ...more });
    emit('window:DOMContentLoaded');
    const begin = () => emit('grip:pointerdown', { screenX: 256 * scale });
    begin();
    emit('root:pointermove', { screenX: 190 * scale });
    emit('root:keydown', { key: 'Escape' });
    emit('root:pointerup', { screenX: 190 * scale });
    assert.deepEqual(sent, [['bar:resize', 190, false], ['bar:cancel-resize']]);
  }
});

test('Shift+Tab from the library reaches the visible fold control only', () => {
  const library = { setAttribute() {} };
  const sent: string[] = [];
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  runInNewContext(CODE, {
    HTMLElement: class {},
    Element: class {},
    ipcRenderer: {
      send: (name: string) => sent.push(name),
      on: (name: string, run: () => void) => {
        handlers[name] = run;
      },
    },
    addEventListener: (name: string, run: () => void) => {
      handlers[name] = run;
    },
    document: {
      documentElement: { style: {}, dataset: {} },
      querySelector: (selector: string) =>
        selector === '.library' ? library : null,
      querySelectorAll: () => [],
    },
  });
  for (const outside of [true, false]) {
    handlers['bar:state']?.(null, {
      active: null,
      look: {},
      folded: true,
      outside,
    });
    sent.length = 0;
    handlers.keydown?.({
      key: 'Tab',
      shiftKey: true,
      target: library,
      preventDefault() {
        sent.push('prevented');
      },
    });
    assert.deepEqual(sent, outside ? ['prevented', 'bar:outside'] : []);
  }
});

test('a ready and a failed update are said once, and progress never', () => {
  const written: string[] = [];
  const region = {
    text: '',
    get textContent() {
      return this.text;
    },
    set textContent(next: string) {
      this.text = next;
      written.push(next);
    },
  };
  let hear = (_event: unknown, _state: unknown) => {};
  runInNewContext(CODE, {
    ipcRenderer: {
      on: (channel: string, run: typeof hear) => {
        if (channel === 'bar:state') hear = run;
      },
      send: () => {},
    },
    addEventListener: () => {},
    document: {
      documentElement: { style: { setProperty: () => {} }, dataset: {} },
      activeElement: null,
      querySelector: (wanted: string) =>
        wanted === 'nav > .said' ? region : null,
      querySelectorAll: () => [],
    },
  });
  const told = (look: string, label: string) =>
    hear(null, { look: {}, update: { look, share: null, label } });
  told('busy', 'Downloading version 53 · 10%');
  told('busy', 'Downloading version 53 · 11%');
  told('ready', 'Version 53 is ready');
  told('ready', 'Version 53 is ready');
  told('failed', 'Couldn’t install version 53');
  assert.deepEqual(written, [
    'Version 53 is ready',
    'Couldn’t install version 53',
  ]);
  assert.ok(pageOf('en').includes('<p class="said" role="status"></p>'));
});
