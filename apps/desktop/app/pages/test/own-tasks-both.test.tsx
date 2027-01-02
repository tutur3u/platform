import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { parseHTML } from 'linkedom';
import type {
  Fields,
  Page,
  Read,
  Row,
  Source,
} from '../../src/shared/places/contract';
import type { TaskRow } from '../src/ui/routes/own-tasks/calls';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const row = (kind: string, id: string, fields: Fields): Row => ({
  ...{ kind, id, fields, seen: '', inTrash: false, cannot: {}, locked: {} },
});
const ROWS: Record<string, Row> = {
  boards: row('board', 'b', { name: 'Board' }),
  lists: row('list', 'l', { board: 'b', name: 'Plans', status: 'active' }),
  fleetTask: row('fleetTask', 't', {
    fleetOwner: 'Reviewer', fleetNeeds: true, reason: 'Select a day',
  }),
  some: row('task', 't', {
    fleetCode: 'Q-42', fleetNeeds: true,
    ...{ name: 'Kept online', board: 'b', list: 'l', done: false },
  }),
};

/** The page of a workspace, with a task on this Mac and one over there. */
async function open(place: Partial<Source['place']>) {
  const { window, document } = parseHTML(
    '<html><head></head><body><main></main></body></html>'
  );
  const clears = new Set<() => void>();
  const changes = new Set<() => void>();
  const listen = (group: Set<() => void>) => (run: () => void) => {
    group.add(run);
    return () => group.delete(run);
  };
  const news = new Set<() => void>();
  const state = {
    isIn: true, isLocked: false, missing: false,
    detail: Promise.resolve(), activity: [] as Row[],
  };
  const asked: string[] = [];
  const requests: string[] = [];
  const mac: Record<string, unknown> = {
    tasks: [
      {
        ...{ id: 'm', name: 'Kept on the Mac', list: 'home', priority: null },
        ...{ start: null, end: null, completed: null },
      },
    ],
    counts: { open: 1, done: 0 },
    lists: [{ id: 'home', name: 'To do', status: 'not_started', colour: '' }],
  };
  const globals = {
    ...{ window, document, location: { hash: '#/tasks' } },
    ...{ HTMLElement: window.HTMLElement, Element: window.Element },
    ...{ Node: window.Node, HTMLFormElement: window.HTMLFormElement },
    navigator: { language: 'en', onLine: true, userAgent: '' },
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
    cancelAnimationFrame: (timer: number) => clearTimeout(timer),
    scrollTo() {},
    tuturuuu: {
      ...{ onClear: listen(clears), onChange: listen(changes) },
      onSave: () => () => {},
      async call(name: string) {
        asked.push(name);
        return state.isLocked || !Object.hasOwn(mac, name)
          ? { ok: false, why: 'failed' }
          : { ok: true, value: mac[name] };
      },
    },
  };
  const before = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries(globals)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      ...{ value, configurable: true, writable: true },
    });
  }
  const source: Source = {
    place: { is: 'workspace', name: 'Personal', word: 'w', ...place },
    state: async () => ({ is: 'read-only', why: 'not-yet' }),
    async list(name): Promise<Read<Page>> {
      requests.push(name);
      if (!state.isIn) return { is: 'closed', why: 'sign-in' };
      if (name === 'fleetActivity')
        return { is: 'here', value: { rows: state.activity, next: null } };
      if (name === 'fleetTask') await state.detail;
      const one = state.missing && name === 'fleetTask' ? undefined : ROWS[name];
      return { is: 'here', value: { rows: one ? [one] : [], next: null } };
    },
    read: async () => ({ is: 'gone' }),
    save: async () => {
      throw new Error('This page saves nothing');
    },
    tryAgain: async () => {},
    onNews: listen(news),
  };
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspaceTasksPage } = await import(
    '../src/ui/routes/own-tasks/workspace-page'
  );
  const outer = new QueryClient();
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <WorkspaceTasksPage source={source} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
    ...{ isServer: false, origin: 'http://localhost' },
  });
  const root = createRoot(document.querySelector('main') as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={outer}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>
    </I18nProvider>
  );
  await pause(250);
  return {
    ...{ state, asked, requests },
    news: () => { for (const run of news) run(); },
    card: () => document.querySelector<HTMLButtonElement>('[data-task][aria-expanded]'),
    shown: () => document.body.textContent ?? '',
    button: (words = 'Include this Mac') =>
      [...document.querySelectorAll('button')].find(
        (one) => one.textContent === words
      ) as unknown as HTMLButtonElement | undefined,
    tell(which: 'clear' | 'change') {
      for (const run of [...(which === 'clear' ? clears : changes)]) run();
    },
    async close() {
      root.unmount();
      await pause(30);
      outer.clear();
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

test('one order for both places, by date and then by name', async () => {
  const { together } = await import('../src/ui/routes/own-tasks/both');
  const one = (name: string, end: number | null): TaskRow => ({
    ...{ id: name, name, end, list: 'l' },
    ...{ priority: null, start: null, completed: null },
  });
  const all = together(
    [one('d', null), one('b', 2)],
    [one('c', null), one('b', 2), one('a', 1)]
  );
  expect(all.map(({ name, isHere }) => `${name} ${isHere}`)).toEqual([
    ...['a false', 'b true', 'b false', 'c false', 'd true'],
  ]);
});

test('this Mac is only asked after a click, and only read', async () => {
  const page = await open({ isPersonal: true });
  try {
    expect(page.shown()).toContain('Kept online');
    expect(page.shown()).not.toContain('Kept on the Mac');
    expect(page.asked).not.toContain('tasks');
    page.button()?.click();
    await pause(150);
    expect(page.shown()).toContain('Kept online');
    expect(page.shown()).toContain('Kept on the Mac');
    const reads = ['tasks', 'lists', 'counts', 'taskChoices'];
    expect(page.asked.filter((name) => !reads.includes(name))).toEqual([]);
  } finally {
    await page.close();
  }
});

test('a workspace of a team never shows this Mac', async () => {
  const page = await open({ name: 'personal', word: 'personal' });
  try {
    expect(page.shown()).toContain('Kept online');
    expect(page.button()).toBeUndefined();
    expect(page.button('Fleet')).toBeUndefined();
  } finally {
    await page.close();
  }
});

test('lock, sign-out and another account take both parts away', async () => {
  const page = await open({ isPersonal: true });
  try {
    const isEmpty = () => {
      expect(page.shown()).not.toContain('Kept online');
      expect(page.shown()).not.toContain('Kept on the Mac');
    };
    page.button()?.click();
    await pause(150);
    expect(page.shown()).toContain('Kept on the Mac');
    page.state.isLocked = true;
    page.tell('clear');
    await pause(100);
    isEmpty();
    // Somebody else opens it, and the website doesn't know them.
    page.state.isLocked = false;
    page.state.isIn = false;
    page.tell('change');
    await pause(250);
    isEmpty();
  } finally {
    await page.close();
  }
});

test('a website that refuses the sign-in takes this Mac away as well', async () => {
  const page = await open({ isPersonal: true });
  try {
    page.button()?.click();
    await pause(150);
    expect(page.shown()).toContain('Kept on the Mac');
    // No news of a lock or a sign-out comes. Only the next answer says no.
    page.state.isIn = false;
    page.button('Refresh')?.click();
    await pause(250);
    expect(page.shown()).not.toContain('Kept online');
    expect(page.shown()).not.toContain('Kept on the Mac');
  } finally {
    await page.close();
  }
});

test('Fleet opens from Tasks, reads only the selected card and closes on refusal', async () => {
  const page = await open({ isPersonal: true });
  try {
    const reads = () => page.requests.filter((name) => name === 'fleetTask');
    expect(page.button('Fleet')).toBeDefined();
    page.button('Fleet')?.click();
    await pause(100);
    expect(page.shown()).toContain('Q-42');
    expect(page.shown()).toContain('Needs me');
    expect(page.shown()).not.toContain('Kept on the Mac');
    expect(page.shown()).not.toContain('Select a day');
    expect(reads()).toHaveLength(0);
    page.card()?.click();
    await pause(100);
    expect(reads()).toHaveLength(1);
    expect(page.shown()).toContain('Reviewer');
    expect(page.shown()).toContain('Select a day');
    const openTask = page.button('Open task');
    expect(openTask).toBeDefined();
    openTask?.focus();
    let resume = () => {};
    page.state.detail = new Promise<void>(resolve => { resume = resolve; });
    page.button('Refresh')?.click();
    await pause(100);
    expect(reads().length).toBeGreaterThan(1);
    expect(page.button('Open task')).toBe(openTask);
    resume();
    await pause(100);
    expect(page.button('Open task')).toBe(openTask);
    expect(page.card()?.getAttribute('aria-expanded')).toBe('true');
    expect(page.card()?.disabled).toBe(false);
    expect(page.shown()).toContain('Select a day');
    page.card()?.click();
    await pause(80);
    expect(page.shown()).not.toContain('Select a day');
    page.state.missing = true;
    page.card()?.click();
    await pause(120);
    expect(page.shown()).toContain('Task details unavailable');
    expect(page.shown()).toContain('Q-42');
    page.card()?.click();
    await pause(80);
    const before = reads().length;
    page.state.isIn = false;
    page.card()?.click();
    await pause(150);
    expect(reads()).toHaveLength(before + 1);
    expect(page.shown()).not.toContain('Kept online');
    expect(page.shown()).not.toContain('Reviewer');
    expect(page.shown()).not.toContain('Q-42');
    expect(page.asked).not.toContain('tasks');
  } finally {
    await page.close();
  }
});

test('a lock or change of account clears the expanded Fleet card and its reason', async () => {
  const page = await open({ isPersonal: true });
  try {
    for (const change of ['lock', 'account']) {
      page.button('Fleet')?.click();
      await pause(100);
      page.card()?.click();
      await pause(100);
      expect(page.shown()).toContain('Select a day');
      page.state.isLocked = change === 'lock';
      page.tell('clear');
      await pause(80);
      expect(page.shown()).not.toContain('Select a day');
      expect(page.shown()).not.toContain('Q-42');
      page.state.isLocked = false;
      page.state.isIn = change === 'lock';
      page.tell('change');
      await pause(200);
      expect(page.shown()).not.toContain('Select a day');
      expect(page.shown()).not.toContain('Q-42');
      if (change === 'account') expect(page.shown()).not.toContain('Kept online');
    }
  } finally {
    await page.close();
  }
});

function snapshot() {
  const checkedAt = Date.now();
  const updated = checkedAt - 180_000;
  return [
    row('fleetSummary', 'overview', {
      name: 'Coordinator', state: 'running', generatedAt: updated,
      receivedAt: updated, checkedAt, waiting: 0, idle: 0, running: 2, queued: 0, failed: 0,
    }),
    row('fleetThread', 'thread', {
      title: 'Review sample', project: 'Tasks', state: 'running', resolution: null,
      machine: 'Test laptop', updated,
    }),
    row('fleetMachine', 'machine', {
      name: 'Test laptop', state: 'online', coverage: 'partial', seen: updated,
    }),
    row('fleetQuestion', 'question', {
      title: 'Check the plan', thread: 'Review sample', urgency: 'high',
      action: 'reply', pickedUp: false, revision: 2, answered: updated,
      created: updated, deadline: null,
    }),
    row('fleetRelease', 'release', {
      main: 'frozen', head: '1234abc', queued: 0, production: 'healthy',
      deployed: 'abcdef0', migrations: null, pending: null,
    }),
  ];
}

test('Activity reads on demand, separates pickup from an answer, and forgets a refused snapshot', async () => {
  const page = await open({ isPersonal: true });
  const reads = () => page.requests.filter(name => name === 'fleetActivity').length;
  try {
    page.state.activity = snapshot();
    page.button('Fleet')?.click();
    await pause(100);
    expect(reads()).toBe(0);
    const activity = page.button('Activity');
    expect(activity).toBeDefined();
    expect(activity?.hasAttribute('disabled')).toBe(false);
    activity?.click();
    await pause(120);
    expect(reads()).toBe(1);
    expect(page.shown()).toContain('Out of date');
    expect(page.shown()).toContain('Review sample');
    expect(page.shown()).toContain('list may be incomplete');
    expect(page.shown()).not.toContain('Q-42');
    page.button('Questions')?.click();
    await pause(60);
    expect(page.shown()).toContain('Check the plan');
    expect(page.shown()).toContain('Revision 2');
    expect(page.shown()).toContain('Awaiting pickup');
    expect(page.shown()).not.toContain('Answer received');
    expect(page.button('Approve')).toBeUndefined();
    page.button('Machines')?.click();
    await pause(60);
    expect(page.shown()).toContain('Partial list');
    page.button('Releases')?.click();
    await pause(60);
    expect(page.shown()).toContain('1234abc');
    expect(page.shown()).toContain('Healthy');
    expect(page.shown()).toContain('Unknown');
    page.news();
    await pause(120);
    expect(reads()).toBe(1);
    page.state.activity = [row('fleetUnavailable', 'absent', { reason: 'access' })];
    page.button('Refresh')?.click();
    await pause(180);
    expect(reads()).toBe(2);
    expect(page.shown()).toContain('cannot read fleet activity');
    expect(page.shown()).not.toContain('1234abc');
    expect(page.shown()).not.toContain('Coordinator');
    page.button('Tasks')?.click();
    await pause(80);
    expect(page.shown()).toContain('Q-42');
    page.state.activity = snapshot();
    page.button('Activity')?.click();
    await pause(100);
    expect(reads()).toBe(3);
    expect(page.shown()).toContain('Review sample');
    page.tell('clear');
    await pause(90);
    expect(page.shown()).not.toContain('Review sample');
    expect(page.shown()).not.toContain('Coordinator');
    expect(page.asked).not.toContain('tasks');
  } finally {
    await page.close();
  }
});
