import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { WebContents } from 'electron';
import { styleWebPage, WEB_FOCUS } from '../src/main/web-focus.ts';
import { DRAG_EDGE } from '../src/main/window-top.ts';

function aPage() {
  const styles: string[] = [];
  const page = Object.assign(new EventEmitter(), {
    ...{ url: '', isGone: false, styles },
    getURL: () => page.url,
    isDestroyed: () => page.isGone,
    insertCSS: async (css: string) => String(styles.push(css)),
  });
  styleWebPage(page as unknown as WebContents);
  const load = (url: string) => {
    page.url = url;
    page.emit('dom-ready');
  };
  return { page, styles, load };
}

test('each page of the website gets the quiet focus once', () => {
  const { load, styles } = aPage();
  load('https://tuturuuu.com/personal/tasks');
  assert.deepEqual(styles, [`${WEB_FOCUS}\n${DRAG_EDGE}`]);
  load('https://tuturuuu.com/personal/calendar');
  assert.equal(styles.length, 2);
});

test('no other page is touched', () => {
  const { load, page, styles } = aPage();
  for (const url of [
    'https://example.com/',
    'https://tuturuuu.com.example.com/',
    'http://tuturuuu.com/',
    'data:text/html,offline',
    '',
  ])
    load(url);
  page.isGone = true;
  load('https://tuturuuu.com/');
  assert.deepEqual(styles, []);
});

test('a page that is gone by then does no harm', async () => {
  const { load, page } = aPage();
  page.insertCSS = () => Promise.reject(new Error('gone'));
  load('https://tuturuuu.com/');
  await new Promise((resolve) => setImmediate(resolve));
});

test('the style fetches nothing and leaves clear rings to who asks for them', () => {
  assert.doesNotMatch(WEB_FOCUS, /url\(|@import|https?:/);
  assert.match(
    WEB_FOCUS,
    /^\s*@media not \(prefers-contrast: more\) \{ @media not \(forced-colors: active\) \{/
  );
  const count = (sign: string) => WEB_FOCUS.split(sign).length;
  assert.equal(count('{'), count('}'));
});
