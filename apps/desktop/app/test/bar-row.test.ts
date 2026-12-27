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

/** The title that the sidebar's own script gives a button under the pointer. */
function titleOf(press: string, name: string, keys: string | null) {
  const span = { textContent: name, offsetParent: {}, scrollWidth: 1 };
  class Element {
    title = '';
    dataset = { press };
    closest = () => this;
    querySelectorAll = () => [{ ...span, clientWidth: 1 }];
    querySelector = () => (keys === null ? null : { textContent: keys });
  }
  const button = new Element();
  let hear: (event: null, state: object) => void = () => assert.fail();
  let point: (event: object) => void = () => assert.fail();
  runInNewContext(CODE, {
    Element,
    ipcRenderer: {
      send: () => {},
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
    return button.title;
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
    title: '',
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
  return (profile: object, folded = false) => {
    hear(null, { active: null, look: {}, folded, profile });
    return {
      initials: initials.textContent,
      name: name.textContent,
      count: count.textContent,
      label: row.ariaLabel,
      title: row.title,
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
    assert.deepEqual(draw(nobody), { ...unknown, title: '' });
    assert.deepEqual(draw(nobody, true), { ...unknown, title: you });
    const name = 'Mai Anh';
    assert.deepEqual(draw({ name, initials: 'MA', badge: '3' }), {
      ...{ initials: 'MA', name, count: '3' },
      ...{ label: `${name}, 3 ${unread}`, title: '' },
    });
    assert.deepEqual(draw(nobody), { ...unknown, title: '' });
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
  const search = titleOf('search', 'Search', '⌘K');
  assert.deepEqual([search(false), search(true)], ['', 'Search ⌘K']);
  assert.equal(titleOf('library', 'Anna', null)(true), 'Anna');
});
