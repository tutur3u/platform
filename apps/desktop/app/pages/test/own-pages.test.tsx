import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { SettingsSession } from '../src/ui/app/settings/session';
import { I18nProvider } from '../src/ui/i18n';
import { OwnStore } from '../src/ui/routes/chat/own-store';
import { GraphPage } from '../src/ui/routes/graph';
import { recordQuery, wholeQuery } from '../src/ui/routes/graph/calls';
import { Details } from '../src/ui/routes/graph/details';
import { MemoryPage } from '../src/ui/routes/remembered';

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>'
);
const clears = new Set<() => void>();
const changes = new Set<() => void>();
const listen = (all: Set<() => void>) => (run: () => void) => {
  all.add(run);
  return () => all.delete(run);
};
type Answer = (name: string) => OwnAnswer | Promise<OwnAnswer>;
let answer: Answer = () => ({ ok: false, why: 'failed' });
let heard: string[] = [];
Object.assign(window, {
  tuturuuu: {
    call: async (name: string) => {
      heard.push(name);
      return answer(name);
    },
    onClear: listen(clears),
    onChange: listen(changes),
  },
});
const pretend = {
  requestAnimationFrame: () => 1,
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  localStorage: { getItem: () => 'en', setItem() {} },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLIFrameElement: window.HTMLIFrameElement ?? class {},
  // A choice on the Memory page asks whether it stands in a form.
  HTMLFormElement: window.HTMLFormElement ?? class {},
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const text = () => document.getElementById('root')?.textContent ?? '';
let root: Root | undefined;
/** The store of the whole window. It stays while pages come and go, as in the app. */
let shared = new QueryClient();
async function show(page: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  root ??= createRoot(document.getElementById('root') as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={shared}>{page}</QueryClientProvider>
    </I18nProvider>
  );
  await settle();
}
afterEach(async () => {
  root?.unmount();
  root = undefined;
  await settle();
  expect(clears.size).toBe(0);
  shared = new QueryClient();
  heard = [];
});

const value = (value: unknown): OwnAnswer => ({ ok: true, value: { value } });
const FAILED: OwnAnswer = { ok: true, value: { code: 'timeout' } };
const note = (title: string) => ({
  id: title,
  title,
  body: title,
  origin: 'user',
  editedBy: null,
  createdAt: 1,
  updatedAt: 1,
});
const node = (title: string) => ({
  id: 'bread',
  collectionId: 'bakes',
  title,
  degree: 0,
});
/** What the engine gives while this account is there. */
const of =
  (who: string): Answer =>
  (name) =>
    value(
      {
        'remembered.saved': [note(`Secret of ${who}`)],
        'remembered.waiting': [],
        'remembered.learning': { mode: 'off' },
        'remembered.use': { recall: true },
        'graph.collections': [],
        'graph.map': {
          nodes: [node(`Secret of ${who}`)],
          edges: [],
          truncated: false,
        },
        'graph.edges': { edges: [] },
        'graph.record': { id: 'bread', data: { name: `Record of ${who}` } },
        'graph.links': { outgoing: [], incoming: [] },
      }[name]
    );

/** What Graph has read, without the drawing: that one needs a real window. */
function GraphData() {
  const whole = useQuery(wholeQuery());
  const record = useQuery(recordQuery('bread'));
  return (
    <p>
      {JSON.stringify([whole.data, record.data])}
      {whole.isError && record.isError && 'both failed'}
    </p>
  );
}
const PAGES: [string, ReactNode, string][] = [
  [
    'Memory',
    <OwnStore key="memory">
      <MemoryPage />
    </OwnStore>,
    'took too long',
  ],
  [
    'Graph and its details',
    <OwnStore key="graph">
      <GraphData />
    </OwnStore>,
    'both failed',
  ],
];

for (const [name, page, trouble] of PAGES) {
  test(`${name}: leave as A, become B elsewhere, come back while B waits and fails`, async () => {
    answer = of('A');
    await show(page);
    expect(text()).toContain('Secret of A');
    await show(<p>Records</p>);
    expect(text()).toBe('Records');
    // Nobody here hears of the other account.
    expect(clears.size).toBe(0);
    const { promise, resolve } = Promise.withResolvers<OwnAnswer>();
    answer = () => promise;
    await show(page);
    expect(text()).not.toContain('of A');
    resolve(FAILED);
    await settle();
    expect(text()).toContain(trouble);
    expect(text()).not.toContain('of A');
    // And B sees B's own afterwards.
    answer = of('B');
    await show(<p>Records</p>);
    await show(page);
    expect(text()).toContain('Secret of B');
  });

  test(`${name}: what was asked as A and comes late is not shown to B`, async () => {
    const late: (() => void)[] = [];
    answer = (name) =>
      new Promise((resolve) =>
        late.push(() => resolve(of('A')(name) as never))
      );
    await show(page);
    expect(late.length).toBeGreaterThan(1);
    await show(<p>Records</p>);
    answer = () => FAILED;
    await show(page);
    for (const come of late) come();
    await settle();
    expect(text()).not.toContain('of A');
  });

  test(`${name}: another account while the page is open`, async () => {
    answer = of('A');
    await show(page);
    expect(text()).toContain('Secret of A');
    answer = () => new Promise(() => {});
    for (const clear of [...clears]) clear();
    await settle();
    expect(text()).not.toContain('of A');
  });
}

/** The details beside something that shows whether the map would still stand. */
function MapWithDetails() {
  const whole = useQuery(wholeQuery());
  return (
    <>
      <p>{whole.isError ? 'the map is gone' : 'the map stands'}</p>
      <Details
        node={node('Bread')}
        collections={[]}
        order={[]}
        direct={[]}
        onOpen={() => {}}
        onClose={() => {}}
      />
    </>
  );
}

test('the map hears it when only the details find the project gone', async () => {
  let isThere = true;
  answer = (name) => {
    if (name === 'graph.record') isThere = false;
    return isThere || name === 'graph.links'
      ? of('A')(name)
      : { ok: true, value: { code: 'workspace_missing' } };
  };
  // The map is read before the details here, so its first answer is good.
  await show(
    <OwnStore>
      <MapWithDetails />
    </OwnStore>
  );
  await settle();
  expect(heard.filter((name) => name === 'graph.map').length).toBe(2);
  expect(text()).toContain('the map is gone');
  expect(text()).toContain('no longer exists');
});

test('nothing that a page reads reaches the store of the whole window', async () => {
  answer = () => new Promise(() => {});
  for (const page of [<GraphPage key="graph" />, <MemoryPage key="memory" />]) {
    heard = [];
    await show(<OwnStore>{page}</OwnStore>);
    expect(heard.length).toBeGreaterThan(1);
    expect(shared.getQueryCache().getAll()).toEqual([]);
  }
});

for (const [code, message] of [
  ['workspace_missing', 'no longer exists'],
  ['workspace_deleted', 'no longer exists'],
  ['project_database_unavailable', 'opened safely'],
  ['timeout', 'No records yet'],
] as const) {
  test(`Graph: only the identity read reports ${code}`, async () => {
    answer = (name) => {
      if (name === 'graph.you') return { ok: true, value: { code } };
      if (name === 'graph.map')
        return value({ nodes: [], edges: [], truncated: false });
      return of('A')(name);
    };
    await show(
      <OwnStore>
        <GraphPage />
      </OwnStore>
    );
    await settle();
    expect(heard).toContain('graph.you');
    expect(text()).toContain(message);
    expect(heard.filter((name) => name === 'graph.map').length).toBe(
      code === 'timeout' ? 1 : 2
    );
    if (code !== 'timeout') expect(text()).not.toContain('No records yet');
  });
}

function Preference() {
  const read = useQuery({
    queryKey: ['settings-mac', 'memory-preferences'],
    queryFn: async () => {
      const result = await answer('preference');
      if (!result.ok) throw new Error();
      return String(result.value);
    },
  });
  return <p>{read.data ?? 'waiting'}</p>;
}

test('Settings drops the mounted preference at clear and ignores an old reply after returning', async () => {
  let preference: OwnAnswer | Promise<OwnAnswer> = {
    ok: true,
    value: 'previous setting',
  };
  answer = (name) =>
    name === 'preference' ? preference : { ok: false, why: 'failed' };
  await show(
    <SettingsSession>
      <Preference />
    </SettingsSession>
  );
  expect(text()).toContain('previous setting');
  const clear = () => {
    for (const run of [...clears]) run();
  };
  const change = () => {
    for (const run of [...changes]) run();
  };
  clear();
  expect(text()).toBe('');
  const late = Promise.withResolvers<OwnAnswer>();
  preference = late.promise;
  change();
  await settle();
  expect(text()).toBe('waiting');
  clear();
  preference = { ok: true, value: 'current setting' };
  change();
  await settle();
  expect(text()).toBe('current setting');
  late.resolve({ ok: true, value: 'stale setting' });
  await settle();
  expect(text()).toBe('current setting');
  expect(shared.getQueryCache().getAll()).toEqual([]);
});

test('Profile clears immediately and a previous profile cannot return in a new session', async () => {
  const { default: Profile } =
    await import('../src/ui/app/settings/account-security');
  const late = Promise.withResolvers<OwnAnswer>();
  let signedIn = true;
  let profile: OwnAnswer | Promise<OwnAnswer> = {
    ok: true,
    value: { name: 'First', email: 'first@example.invalid' },
  };
  answer = (name) => {
    if (name === 'settings.facts')
      return { ok: true, value: { signedIn, isHere: !signedIn } };
    if (name === 'settings.profile') return profile;
    return { ok: false, why: 'failed' };
  };
  await show(
    <SettingsSession>
      <Profile />
    </SettingsSession>
  );
  expect(text()).toContain('first@example.invalid');
  const clear = () => {
    for (const run of [...clears]) run();
  };
  const change = () => {
    for (const run of [...changes]) run();
  };
  clear();
  expect(text()).toBe('');
  profile = late.promise;
  change();
  await settle();
  expect(heard.filter((name) => name === 'settings.profile')).toHaveLength(2);
  clear();
  expect(text()).toBe('');
  await settle();
  expect(text()).toBe('');
  profile = {
    ok: true,
    value: { name: 'Next', email: 'next@example.invalid' },
  };
  change();
  await settle();
  expect(text()).toContain('next@example.invalid');
  late.resolve({
    ok: true,
    value: { name: 'Old', email: 'late@example.invalid' },
  });
  await settle();
  expect(text()).toContain('next@example.invalid');
  expect(text()).not.toContain('late@example.invalid');
  clear();
  expect(text()).toBe('');
  signedIn = false;
  change();
  await settle();
  expect(text()).not.toContain('@example.invalid');
  expect(heard.filter((name) => name === 'settings.profile')).toHaveLength(3);
  expect(shared.getQueryCache().getAll()).toEqual([]);
});
