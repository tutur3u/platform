import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { enMoved, MOVED_ADDRESS } from '../src/ui/i18n/moved';
import { browserPage, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The clocks of the line itself are turned by hand: its look every 5 s and its count every second. */
const clocks = new Map<object, { run: () => void; ms: number }>();
const real = { start: globalThis.setInterval, stop: globalThis.clearInterval };
beforeAll(() => {
  globalThis.setInterval = ((run: () => void, ms: number) => {
    if (ms !== 1000 && ms !== 5000) return real.start(run, ms);
    const clock = {};
    clocks.set(clock, { run, ms });
    return clock;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((clock: never) => { if (!clocks.delete(clock)) real.stop(clock); }) as typeof clearInterval;
});
/** What the Mac app gives a page. This page keeps such names in what all test files of a run share, so they go again at the end: with them, Lumen takes itself for the Mac app and shows no microphone. */
const given = ['lumenHolding', 'lumenOccupied', 'lumenDesktop', 'open'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
afterAll(() => {
  globalThis.setInterval = real.start;
  globalThis.clearInterval = real.stop;
  for (const [name, before] of given) if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name);
});

const tick = (ms: number, times = 1) => act(async () => {
  for (let n = 0; n < times; n++) for (const clock of [...clocks.values()]) if (clock.ms === ms) clock.run();
  await rest();
});

/** The line in a page of its own, beside an app that keeps what was shown. */
async function open(at: string, status: { shown: boolean } | null = { shown: false }) {
  let moved = status && { data: 'stays' as const, ...status };
  const told: string[] = [];
  const answer = async () => ({ version: '0.6.6', automatic: true, phase: 'current', next: null, moved });
  Object.assign(page.document, { hasFocus: () => true });
  Object.assign(page, {
    lumenHolding: async () => '', lumenOccupied: async () => false, open: (url: string) => { told.push(url); },
    lumenDesktop: { onStatus: () => () => {}, getStatus: answer, moved: async () => { told.push('shown'); moved = moved && { ...moved, shown: true }; return answer(); } },
  });
  const [{ I18nProvider }, { MovedLine }] = await Promise.all([import('../src/ui/i18n'), import('../src/ui/components/moved-notice')]);
  const root = createRootRoute({ component: () => <div data-shell-page=""><MovedLine /></div> });
  const paths = ['/', '/chat', '/tasks'].map((path) => createRoute({ getParentRoute: () => root, path }));
  const router = createRouter({ routeTree: root.addChildren(paths), history: createMemoryHistory({ initialEntries: [at] }), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const view = createRoot(place as unknown as Element);
  await act(async () => { view.render(<QueryClientProvider client={new QueryClient()}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>); await rest(); });
  return {
    told,
    line: () => place.querySelector('[data-moved]'),
    /** Waits for the line, because the app is asked several things before it may appear. */
    appears: async () => {
      for (let tries = 0; tries < 100 && !place.querySelector('[data-moved]'); tries++) await act(() => rest());
      expect(place.querySelector('[data-moved]')?.textContent).toContain(`${enMoved['moved.line']} ${enMoved['moved.stays']}`);
    },
    press: (words: string) => act(async () => { [...place.querySelectorAll('button')].find((button) => button.textContent === words)!.click(); await rest(); }),
    go: (to: string) => act(async () => { await router.navigate({ to } as never); await rest(); }),
    close: () => act(async () => { view.unmount(); place.remove(); }),
  };
}

test('someone who starts in the chat meets the line on the next page, and going back to the chat does not count as shown', async () => {
  const app = await open('/chat');
  await tick(5000);
  expect(app.line()).toBeNull();
  await app.go('/tasks');
  await app.appears();
  await tick(1000, 20);
  await app.go('/chat');
  expect(app.line()).toBeNull();
  expect(app.told).toEqual([]);
  await app.go('/');
  await app.appears();
  await app.press(enMoved['moved.later']);
  expect(app.line()).toBeNull();
  expect(app.told).toEqual(['shown']);
  await app.go('/tasks');
  await tick(5000);
  expect(app.line()).toBeNull();
  await app.close();
});

test('it gives way to a dialog without counting, and counts once it stood in front for its whole time', async () => {
  const app = await open('/');
  await app.appears();
  await tick(1000, 29);
  const dialog = page.document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  page.document.body.append(dialog);
  await tick(5000);
  expect(app.line()).toBeNull();
  dialog.remove();
  await tick(5000);
  await app.appears();
  Object.assign(page.document, { hasFocus: () => false });
  await tick(1000, 60);
  expect(app.told).toEqual([]);
  Object.assign(page.document, { hasFocus: () => true });
  await tick(1000, 29);
  expect(app.told).toEqual([]);
  await tick(1000);
  expect(app.told).toEqual(['shown']);
  expect(app.line()).toBeNull();
  await app.close();
});

test('the button opens the one fixed address, and nothing appears without a notice or after it was shown', async () => {
  const app = await open('/');
  await app.appears();
  await app.press(enMoved['moved.get']);
  expect(app.told).toEqual(['shown', MOVED_ADDRESS]);
  await app.close();
  for (const status of [null, { shown: true }]) {
    const other = await open('/', status);
    await tick(5000, 3);
    await act(() => rest(300));
    expect(other.line()).toBeNull();
    await other.close();
  }
});
