import { afterEach, expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';
import { placeHint, startTitleHints } from '../src/ui/lib/title-hints';

const { document } = browserPage();
let stop = () => {};
afterEach(() => { stop(); stop = () => {}; });

/** The page with one listener for all. `size` is what every element measures. */
function open(html: string, size = { left: 100, top: 100, width: 80, height: 30 }) {
  document.getElementById('root')!.innerHTML = html;
  const view = {
    document, innerWidth: 800, innerHeight: 600,
    addEventListener: document.addEventListener.bind(document), removeEventListener: document.removeEventListener.bind(document),
  } as unknown as Window;
  const { prototype } = HTMLElement;
  const before = Object.getOwnPropertyDescriptor(prototype, 'getBoundingClientRect');
  Object.defineProperty(prototype, 'getBoundingClientRect', { configurable: true, value: () => ({ ...size, right: size.left + size.width, bottom: size.top + size.height }) });
  const end = startTitleHints(view);
  stop = () => { end(); if (before) Object.defineProperty(prototype, 'getBoundingClientRect', before); else Reflect.deleteProperty(prototype, 'getBoundingClientRect'); };
}
const get = (id: string) => document.getElementById(id) as HTMLElement;
function send(type: string, target: Element, more: object = {}) {
  target.dispatchEvent(Object.assign(new (document.defaultView as unknown as { Event: typeof Event }).Event(type, { bubbles: true }), more));
}
const point = (target: Element, more: object = {}) => send('pointerover', target, { pointerType: 'mouse', clientX: 110, clientY: 110, ...more });
const box = () => document.querySelector('[data-title-hint]')!;
const shown = () => (box().hasAttribute('hidden') ? '' : box().textContent);

test('the words of a title open in one hint, and the element is as before once the pointer leaves', async () => {
  open('<button id="icon" title="Copy link"><svg></svg></button><button id="named" aria-label="Delete" title="Delete for everyone"></button><ul><li id="count" title="Notes">Notes 10</li></ul><p id="other">Text</p>');
  const before = document.getElementById('root')!.innerHTML;
  point(get('icon'));
  // The browser has nothing to show, and a screen reader still finds the name.
  expect(get('icon').getAttribute('title')).toBe('');
  expect(get('icon').getAttribute('aria-label')).toBe('Copy link');
  expect(shown()).toBe('');
  await eventually(() => shown() === 'Copy link');
  expect(box().getAttribute('aria-hidden')).toBe('true');

  point(get('named'));
  expect(get('icon').getAttribute('title')).toBe('Copy link');
  expect(get('icon').hasAttribute('aria-label')).toBe(false);
  expect(get('named').getAttribute('aria-label')).toBe('Delete');
  expect(get('named').getAttribute('aria-description')).toBe('Delete for everyone');
  await eventually(() => shown() === 'Delete for everyone');
  expect(document.querySelectorAll('[data-title-hint]')).toHaveLength(1);

  // A list item takes its name from the title even when it holds text.
  point(get('count'));
  expect(get('count').getAttribute('aria-label')).toBe('Notes');
  point(get('other'));
  expect(shown()).toBe('');
  expect(document.getElementById('root')!.innerHTML).toBe(before);
});

test('new words replace the old ones, and a title taken away stays away', async () => {
  open('<button id="copy" title="Copy"></button>');
  const copy = get('copy');
  point(copy);
  await eventually(() => shown() === 'Copy');
  copy.setAttribute('title', 'Copied');
  await eventually(() => shown() === 'Copied');
  expect([copy.getAttribute('title'), copy.getAttribute('aria-label')]).toEqual(['', 'Copied']);
  copy.removeAttribute('title');
  await eventually(() => shown() === '');
  send('pointerout', copy, { relatedTarget: null });
  expect(copy.outerHTML).toBe('<button id="copy"></button>');
});

test('a press, a key, a finger and text that is already there open no hint', async () => {
  open('<button id="icon" title="Copy"></button><button id="same" title="Save draft"><span>Save</span> <span>draft</span></button>');
  point(get('icon'));
  send('pointerdown', get('icon'));
  await rest(500);
  expect(shown()).toBe('');
  send('pointerout', get('icon'), { relatedTarget: null });
  point(get('icon'), { pointerType: 'touch' });
  expect(get('icon').getAttribute('title')).toBe('Copy');
  point(get('same'));
  await rest(500);
  expect(shown()).toBe('');
  point(get('icon'));
  await eventually(() => shown() === 'Copy');
  send('keydown', get('icon'), { key: 'Escape' });
  expect(shown()).toBe('');
});

test('moving by keyboard opens it and leaves the title alone', async () => {
  open('<button id="icon" title="Copy"></button>');
  const icon = get('icon');
  const { matches } = icon;
  icon.matches = ((rule: string) => rule === ':focus-visible' || matches.call(icon, rule)) as typeof matches;
  // Focus that a press or the app itself moved says nothing.
  send('focusin', icon);
  await rest(500);
  expect(shown()).toBe('');
  send('keydown', icon, { key: 'Tab' });
  send('focusin', icon);
  await eventually(() => shown() === 'Copy');
  expect(icon.outerHTML).toBe('<button id="icon" title="Copy"></button>');
  send('focusout', icon);
  expect(shown()).toBe('');
});

test('a hint stays inside the window', () => {
  const room = { width: 400, height: 300 }, size = { width: 120, height: 30 };
  expect(placeHint({ left: 100, right: 140, top: 50, bottom: 80 }, size, room)).toEqual({ left: 60, top: 88 });
  expect(placeHint({ left: 380, right: 400, top: 270, bottom: 295 }, size, room)).toEqual({ left: 272, top: 232 });
  expect(placeHint({ left: 0, right: 20, top: 0, bottom: 298 }, size, room)).toEqual({ left: 8, top: 8 });
});
