import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';
import { parseHTML } from 'linkedom';
import { type ReactNode, useEffect } from 'react';
import type { Fields, Page, Read, Row, Source } from '../../src/shared/places/contract';
import { textFor } from '../../src/page/text';
import { I18nProvider } from '../src/ui/i18n';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const at = new Date(2026, 11, 24, 10, 45).getTime();
test('Calendar and Tasks show loading while checking workspace membership', async () => {
  for (const app of ['calendar', 'tasks'] as const) {
    const page = await open(app, true);
    try {
      expect(page.shown()).toMatch(/Loading…|Đang tải…/);
      expect(page.requests).toHaveLength(0);
    } finally { await page.close(); }
  }
});
test('a workspace page is drawn as soon as it is loaded, and a failed one is loaded anew', async () => {
  const { WORKSPACE_PAGES } = await import('../src/ui/places/pages');
  const pages = WORKSPACE_PAGES as Record<string, unknown>;
  let loaded = 0;
  let drawn = 0;
  let loads = 0;
  function Made({ source }: { source: Source }) {
    useEffect(() => { drawn = performance.now(); }, []);
    return <p>Page of {source.place.name}</p>;
  }
  pages['made-up'] = async () => {
    loads += 1;
    await pause(30);
    if (loads === 1) throw new Error('Not loaded');
    loaded = performance.now();
    return Made;
  };
  let again = () => {};
  const page = await open('tasks', true, undefined, async () => {
    const { PlacedPage } = await import('../src/ui/places/here');
    const { Boundary } = await import('../src/ui/app/boundary');
    const value = { is: 'workspace', name: 'Fixture team', word: 'w' } as const;
    return <Boundary failed={(run) => { again = run; return <p>Not loaded</p>; }}>
      <PlacedPage app="made-up" here={{ is: 'here', value }} again={() => {}} />
    </Boundary>;
  });
  try {
    expect(page.shown()).toContain('Not loaded');
    again();
    await pause(600);
    expect(page.shown()).toContain('Page of Fixture team');
    expect(loads).toBe(2);
    // With something lazy in between, React would wait for about 270 ms here.
    expect(drawn - loaded).toBeLessThan(150);
  } finally {
    delete pages['made-up'];
    await page.close();
  }
});
const row = (kind: string, id: string, fields: Fields): Row => ({
  kind, id, fields, seen: '', inTrash: false, cannot: {}, locked: {},
});

function answers(list: string, label: string): Page {
  const start = new Date().setHours(10, 0, 0, 0);
  const rows: Record<string, Row> = {
    events: row('event', 'e', { title: label, start, end: start + 3600000, location: '' }),
    boards: row('board', 'b', { name: 'Board' }),
    lists: row('list', 'l', { board: 'b', name: 'Open list', status: 'active', colour: '' }),
    tasks: row('task', 't', { name: label, list: 'l', description: '', done: false }),
    some: row('task', 't', { name: label, board: 'b', list: 'l', done: false }),
  };
  return { rows: [rows[list]!], next: null };
}

async function open(app: 'tasks' | 'calendar', checking = false, custom?: Partial<Source>, instead?: () => Promise<ReactNode>) {
  const { window, document } = parseHTML('<html><head></head><body><div id="root"></div></body></html>');
  const before = new Map<string, PropertyDescriptor | undefined>();
  const clears = new Set<() => void>();
  const globals = {
    window, document, location: { hash: '#/' + app }, HTMLElement: window.HTMLElement,
    Element: window.Element, Node: window.Node, DOMParser: window.DOMParser,
    HTMLFormElement: window.HTMLFormElement, CSSStyleSheet: class { replaceSync() {} },
    navigator: { language: 'en', onLine: true, userAgent: '' },
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
    cancelAnimationFrame: (timer: number) => clearTimeout(timer), scrollTo() {},
    tuturuuu: {
      onClear(run: () => void) { clears.add(run); return () => clears.delete(run); },
      onChange: () => () => {}, onSave: () => () => {},
      async call(name: string) {
        if (name === 'calendar.display') {
          await pause(25);
          const first = new Date().getDay() === 0 ? 'monday' : 'sunday';
          return { ok: true, value: { first, hours: '12', view: 'week' } };
        }
        return { ok: false, why: 'failed' };
      },
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const client = new QueryClient();
  const requests: string[] = [];
  let pending = Promise.withResolvers<'failed' | 'here' | 'no-access' | 'empty'>();
  let previous = true;
  const source: Source = {
    place: { is: 'workspace', name: 'Fixture team', word: 'w' },
    state: async () => ({ is: 'read-only', why: 'not-yet' }),
    before: async question => previous && 'list' in question
      ? { at, value: answers(question.list, 'Last visit') } : null,
    async list(name): Promise<Read<Page>> {
      if (name === 'sync') return { is: 'closed', why: 'offline' };
      requests.push(name);
      const answer = await pending.promise;
      if (answer === 'failed' || answer === 'no-access') return { is: 'closed', why: answer };
      return { is: 'here', value: answer === 'empty' ? { rows: [], next: null } : answers(name, 'New answer') };
    },
    read: async () => ({ is: 'gone' }),
    save: async () => { throw new Error('No save'); },
    tryAgain: async () => {},
    onNews: () => () => {},
    ...custom,
  };
  if (custom?.list) {
    const list = custom.list;
    source.list = (name, given) => {
      requests.push(name);
      return list(name, given);
    };
  }
  let unmount = () => {};
  const close = async () => {
    unmount();
    pending.resolve('empty');
    await pause(30);
    client.clear();
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  try {
    const { createRoot } = await import('react-dom/client');
    const View = app === 'calendar'
      ? (await import('../src/ui/routes/calendar/workspace')).WorkspaceCalendar
      : (await import('../src/ui/routes/own-tasks/workspace-page')).WorkspaceTasksPage;
    const { PlacedPage } = await import('../src/ui/places/here');
    const other = await instead?.();
    const all = createRootRoute({ component: () => other ? other : checking
      ? <PlacedPage app={app} here={null} again={() => {}} />
      : <View source={source} /> });
    const router = createRouter({
      routeTree: all.addChildren([createRoute({ getParentRoute: () => all, path: '/$' })]),
      history: createMemoryHistory({ initialEntries: ['/' + app] }),
      isServer: false, origin: 'http://localhost',
    });
    const root = createRoot(document.getElementById('root') as never);
    unmount = () => root.unmount();
    root.render(<I18nProvider><QueryClientProvider client={client}>
      <RouterProvider router={router as never} />
    </QueryClientProvider></I18nProvider>);
    const shadow = () => Array.from(document.querySelectorAll('div')).find(node => node.shadowRoot)?.shadowRoot;
    const shown = () => (document.body.textContent ?? '') + (shadow()?.innerHTML ?? '');
    for (let i = 0; i < 60 && !checking && !requests.length; i++) await pause(25);
    await pause(120);
    return {
      close, shown, requests, shadow,
      clear() { for (const clear of clears) clear(); },
      async answer(result: 'here' | 'failed' | 'empty' | 'no-access') {
        pending.resolve(result);
        await pause(200);
      },
      async nextWeek() {
        previous = false;
        pending = Promise.withResolvers();
        const after = shadow()?.querySelector<HTMLButtonElement>('[data-key="after"]');
        expect(after).toBeDefined();
        after!.click();
        await pause(120);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test('a slow or failed sidebar never holds back the week or replaces its events', async () => {
  const next = Promise.withResolvers<Read<Page>>();
  const today = new Date().setHours(0, 0, 0, 0);
  const page = await open('calendar', false, {
    before: async () => null,
    async list(_, given) {
      if (Date.parse(String(given?.from)) === today) return next.promise;
      return { is: 'here', value: answers('events', 'Visible first') };
    },
  });
  try {
    expect(page.shown()).toContain('Visible first');
    next.resolve({ is: 'closed', why: 'failed' });
    await pause(100);
    expect(page.shown()).toContain('Visible first');
    expect(page.shown()).not.toContain(textFor('en').eventsUnavailable);
  } finally {
    next.resolve({ is: 'gone' });
    await page.close();
  }
});

test('the week shows five all-day events and groups the rest under a count', async () => {
  const start = new Date().setHours(0, 0, 0, 0);
  const rows = Array.from({ length: 8 }, (_, i) => row('event', String(i), {
    title: 'All day ' + i, location: '', start, end: start + 86_400_000,
  }));
  const page = await open('calendar', false, {
    before: async () => null,
    list: async () => ({ is: 'here', value: { rows, next: null } }),
  });
  try {
    const day = page.shadow()?.querySelector('.whole details')?.parentElement;
    expect(day?.querySelectorAll(':scope > .event').length).toBe(5);
    expect(day?.querySelector('summary')?.textContent).toBe('+3 more');
    expect(day?.querySelectorAll('details .event').length).toBe(3);
  } finally { await page.close(); }
});

test('changing to month shows the known week and marks days still being read', async () => {
  const pending = Promise.withResolvers<Read<Page>>();
  let known = '';
  const page = await open('calendar', false, {
    async before(question) {
      if (!('list' in question)) return null;
      const key = JSON.stringify(question.given);
      if (!known) known = key;
      return known === key ? { at, value: answers('events', 'Saved week') } : null;
    },
    list: () => pending.promise,
  });
  try {
    const view = page.shadow()?.querySelector<HTMLButtonElement>('[data-key="month"]');
    expect(view).toBeTruthy();
    view!.click();
    await pause(80);
    expect(page.shadow()?.querySelector('.month')?.textContent).toContain('Saved week');
    expect(page.shadow()?.querySelectorAll('.month .waiting').length).toBeGreaterThan(0);
    pending.resolve({ is: 'here', value: answers('events', 'Fresh month') });
    await pause(100);
    expect(page.shown()).toContain('Fresh month');
    expect(page.shadow()?.querySelectorAll('.month .waiting').length).toBe(0);
  } finally {
    pending.resolve({ is: 'gone' });
    await page.close();
  }
});

for (const app of ['calendar', 'tasks'] as const) {
  test(app + ' shows the last visit before the website answers and replaces it', async () => {
    const page = await open(app);
    try {
      expect(page.requests.length).toBeGreaterThan(0);
      expect(page.shown()).toContain('Last visit');
      expect(page.shown()).toContain('Last loaded');
      if (app === 'calendar') expect(page.requests.length).toBeLessThanOrEqual(2);
      await page.answer('here');
      expect(page.shown()).toContain('New answer');
      expect(page.shown()).not.toContain('Last visit');
      if (app === 'calendar') {
        await page.nextWeek();
        expect(page.shown()).toContain(textFor('en').readingPeriod);
        expect(page.shown()).toContain('New answer');
        await page.answer('empty');
        expect(page.shown()).not.toContain('New answer');
      }
    } finally { await page.close(); }
  });

  test(app + ' keeps the time and a retry on failure, then clears on lock', async () => {
    const page = await open(app);
    try {
      await page.answer('failed');
      expect(page.shown()).toContain('Last visit');
      expect(page.shown()).toContain('2026');
      expect(page.shown()).toContain('Try again');
      page.clear();
      await pause(100);
      expect(page.shown()).not.toContain('Last visit');
    } finally { await page.close(); }
  });

  test(app + ' hides the previous result after a denial', async () => {
    const page = await open(app);
    try {
      expect(page.shown()).toContain('Last visit');
      await page.answer('no-access');
      expect(page.shown()).not.toContain('Last visit');
    } finally { await page.close(); }
  });
}
