import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { barPageUrl } from '../src/main/app-bar.ts';
import { stringsFor } from '../src/main/strings.ts';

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

test('folded, a button says its name and its key', () => {
  const search = hintOf('search', 'Search');
  assert.deepEqual([search(false), search(true)], ['Search ⌘K', 'Search ⌘K']);
  const library = hintOf('library', 'Anna');
  assert.deepEqual([library(false), library(true)], ['', 'Anna']);
  // Open, a name says itself, unless only its beginning has room.
  const long = hintOf('library', 'Anna', true);
  assert.deepEqual([long(false), long(true)], ['Anna', 'Anna']);
});
