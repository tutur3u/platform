import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import type { OwnAnswer } from '../../src/shared/own-calls';
import {
  type Board,
  emptyBoard,
  type GoalItem,
  readBoard,
  writeBoard,
} from '../../src/shared/vision/board';
import { en, vi } from '../src/ui/app/texts/vision';
import { I18nProvider } from '../src/ui/i18n';

// The pages find their place in the address, and that file reads the address of its document when it is loaded.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { hash: '' },
});
const { BOARDS } = await import('../src/ui/routes/vision/calls');
const { BoardEditor } = await import('../src/ui/routes/vision/editor');
const { Trouble } = await import('../src/ui/routes/vision/trouble');
Reflect.deleteProperty(globalThis, 'location');

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>'
);
let language = 'en';
let asked: [name: string, value: unknown][] = [];
let answer: (name: string) => OwnAnswer = () => ({ ok: false, why: 'failed' });
Object.assign(window, {
  tuturuuu: {
    call: async (name: string, value: unknown) => {
      asked.push([name, value]);
      return answer(name);
    },
    onChange: () => () => {},
    onClear: () => () => {},
    onSave: () => () => {},
  },
});
/** The fields ask for these. The pretend document measures and checks nothing. */
Object.getPrototypeOf(document.createElement('input')).setCustomValidity =
  () => {};
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const pretend = {
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  localStorage: { getItem: () => language, setItem() {} },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLInputElement: window.HTMLInputElement,
  HTMLFormElement: window.HTMLFormElement ?? class {},
  ResizeObserver: Watcher,
  HTMLIFrameElement: window.HTMLIFrameElement ?? class {},
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(pretend)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
// All test files share one process.
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
let root: Root | undefined;
async function show(page: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root') as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>
    </I18nProvider>
  );
  await settle();
}
afterEach(async () => {
  root?.unmount();
  root = undefined;
  await settle();
  language = 'en';
  asked = [];
});

const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    (one) =>
      one.getAttribute('aria-label') === label ||
      one.textContent?.trim() === label
  );
const click = async (label: string) => {
  const found = button(label);
  if (!found) throw new Error(`No button ${label}`);
  found.dispatchEvent(new window.Event('click', { bubbles: true }) as never);
  await settle();
};
const things = () => [...document.querySelectorAll('[data-vision-item]')];
async function press(key: string, more: object = {}, on?: Element) {
  const event = new window.Event('keydown', { bubbles: true, cancelable: true });
  Object.assign(event, { key, code: '', ...more });
  (on ?? things()[0])?.dispatchEvent(event as never);
  await settle();
}
const goal: GoalItem = {
  kind: 'goal',
  id: '00000000-0000-4000-8000-000000000001',
  v: 1,
  ...{ x: 100, y: 100, w: 400, h: 200 },
  title: 'Học bơi',
  note: '',
  due: '2027-06-30',
  progress: 40,
  colour: 'mint',
  links: [],
};
const PHOTO = '00000000-0000-8000-8000-0000000000aa';
const board: Board = {
  ...emptyBoard(),
  items: [
    goal,
    {
      kind: 'photo',
      id: '00000000-0000-4000-8000-000000000002',
      v: 1,
      ...{ x: 600, y: 100, w: 300, h: 200 },
      photo: PHOTO,
      alt: 'A made-up hill',
      fit: 'cover',
    },
  ],
};
/** Every state that the editor gave to be saved. The store has to take each. */
function drafts() {
  const all: Board[] = [];
  const onDraft = (next: Board) => {
    expect(readBoard(writeBoard(next))).toEqual(next);
    all.push(next);
  };
  return { all, onDraft };
}

test('both languages have every text, and no text is empty', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const [key, text] of Object.entries(en)) {
    const other = vi[key as keyof typeof en];
    expect(other.trim()).not.toBe('');
    const names = (one: string) => (one.match(/\{\w+\}/g) ?? []).sort();
    expect(names(other)).toEqual(names(text));
  }
});

test('a screen reader hears each thing, its progress and its place', async () => {
  answer = () => ({ ok: true, value: [{ id: PHOTO, data: 'UklGRg==' }] });
  for (const [which, words] of [
    ['en', ['Goal: Học bơi. 40% reached. Until 30 Jun 2027. 1 of 2']],
    ['vi', ['Mục tiêu: Học bơi. Đã đạt 40%. Đến 30 thg 6, 2027. 1 trên 2']],
  ] as const) {
    language = which;
    await show(<BoardEditor initial={board} onDraft={() => {}} />);
    const [first, second] = things();
    expect(first?.getAttribute('aria-label')).toBe(words[0]);
    expect(second?.getAttribute('aria-label')).toContain('A made-up hill');
    // The progress stands there as words, and not only as a bar.
    expect(first?.textContent).toContain('40%');
    const help = document.getElementById(
      first?.getAttribute('aria-describedby') ?? ''
    );
    expect(help?.textContent).toBe((which === 'en' ? en : vi)['vision.keys']);
    const image = document.querySelector('img');
    expect(image?.getAttribute('src')).toBe('data:image/webp;base64,UklGRg==');
    // Every button and field has a name.
    for (const one of document.querySelectorAll('button, input')) {
      const name = one.getAttribute('aria-label') ?? one.textContent?.trim();
      expect(name).toBeTruthy();
    }
    root?.unmount();
    root = undefined;
    await settle();
  }
  expect(asked).toEqual([
    ['vision.photos', { ids: [PHOTO] }],
    ['vision.photos', { ids: [PHOTO] }],
  ]);
});

test('the keyboard alone moves, sizes, layers, removes and takes back', async () => {
  answer = () => ({ ok: true, value: [] });
  const { all, onDraft } = drafts();
  await show(<BoardEditor initial={board} onDraft={onDraft} />);
  await press('ArrowRight');
  expect(all.at(-1)?.items[0]).toMatchObject({ x: 110, y: 100, v: 2 });
  await press('ArrowDown', { shiftKey: true });
  expect(all.at(-1)?.items[0]).toMatchObject({ x: 110, y: 150 });
  await press('ArrowRight', { altKey: true });
  expect(all.at(-1)?.items[0]).toMatchObject({ w: 410, h: 200 });
  await press(']', { code: 'BracketRight' });
  expect(all.at(-1)?.items.map(({ kind }) => kind)).toEqual(['photo', 'goal']);
  await press('Delete', {}, things()[1]);
  expect(all.at(-1)?.items).toHaveLength(1);
  expect(all.at(-1)?.gone).toHaveLength(1);
  const status = document.querySelector('[role="status"]');
  expect(status?.textContent).toBe(en['vision.said.removed']);
  await press('z', { metaKey: true });
  expect(all.at(-1)?.items).toHaveLength(2);
  expect(all.at(-1)?.gone).toEqual([]);
  await press('z', { metaKey: true, shiftKey: true });
  expect(all.at(-1)?.items).toHaveLength(1);
});

test('a new goal opens its fields, and Undo takes it away', async () => {
  const { all, onDraft } = drafts();
  await show(<BoardEditor initial={emptyBoard()} onDraft={onDraft} />);
  expect(document.body.textContent).toContain(en['vision.empty']);
  expect(button(en['vision.undo'])?.hasAttribute('disabled')).toBe(true);
  await click(en['vision.goal']);
  expect(all.at(-1)?.items).toHaveLength(1);
  const details = document.querySelector('[data-vision-details]');
  const labels = [...(details?.querySelectorAll('label') ?? [])].map(
    (one) => one.textContent
  );
  expect(labels).toEqual([
    en['vision.name'],
    en['vision.note'],
    en['vision.day'],
  ]);
  await click(en['vision.colour.sky']);
  expect(all.at(-1)?.items[0]).toMatchObject({ colour: 'sky', v: 2 });
  await click(en['vision.undo']);
  await click(en['vision.undo']);
  expect(all.at(-1)?.items).toEqual([]);
  expect(document.querySelector('[data-vision-details]')).toBeNull();
});

test('a photo that this app does not have is said, and the board stays', async () => {
  answer = () => ({ ok: true, value: [] });
  await show(<BoardEditor initial={board} onDraft={() => {}} />);
  expect(things()).toHaveLength(2);
  expect(document.body.textContent).toContain(en['vision.missing']);
});

test('trouble with the file says what to do, in both languages', async () => {
  const state = {
    is: 'damaged',
    earlier: [{ from: 'copy', number: 3, changed: 1_798_000_000_000, entries: 2 }],
    mayStartNew: true,
  } as const;
  for (const [which, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    language = which;
    answer = () => ({ ok: true, value: { is: 'ready' } });
    await show(<Trouble state={{ ...state, earlier: [...state.earlier] }} onAgain={() => {}} />);
    expect(document.body.textContent).toContain(words['vision.trouble.damaged']);
    const [copy] = [...document.querySelectorAll('button')];
    copy?.dispatchEvent(new window.Event('click', { bubbles: true }) as never);
    await settle();
    expect(asked.at(-1)).toEqual(['vision.goBack', { from: 'copy', number: 3 }]);
    root?.unmount();
    root = undefined;
    await settle();
  }
});

test('a board of a later app opens as "newer", and a broken one says so', () => {
  expect(BOARDS.open('{"format":2}').is).toBe('newer');
  expect(BOARDS.open('{"format":1}').is).toBe('broken');
  expect(BOARDS.open(writeBoard(board))).toEqual({ is: 'good', content: board });
  expect(BOARDS.isBlank(emptyBoard())).toBe(true);
});
