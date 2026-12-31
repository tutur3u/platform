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
type Answer = (name: string, given?: unknown) => OwnAnswer | Promise<OwnAnswer>;
let answer: Answer = () => ({ ok: false, why: 'failed' });
let heard: string[] = [];
Object.assign(window, {
  tuturuuu: {
    call: async (name: string, given?: unknown) => {
      heard.push(name);
      return answer(name, given);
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

test('the account leads to its pages on the website, also with this Mac chosen', async () => {
  const { default: Profile } =
    await import('../src/ui/app/settings/account-security');
  const went: unknown[] = [];
  let signedIn = true;
  for (const isHere of [false, true]) {
    answer = (name, given) => {
      if (name === 'settings.go') went.push(given);
      if (name === 'settings.facts')
        return { ok: true, value: { signedIn, isHere } };
      if (name === 'settings.profile')
        return { ok: true, value: { name: 'Anna', email: 'anna@example.com' } };
      return { ok: false, why: 'failed' };
    };
    await show(<Profile />);
    expect(text()).toContain('anna@example.com');
    const buttons = [...document.querySelectorAll('button')].slice(0, 2);
    expect(
      buttons.map((one) => one.getAttribute('aria-label') ?? one.textContent)
    ).toEqual(['Open: Accounts', 'Sign out']);
    for (const button of buttons)
      button.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle();
    expect(went.splice(0)).toEqual(
      ['accounts', 'signOut'].map((page) => ({
        to: 'account',
        page,
      }))
    );
    root?.unmount();
    root = undefined;
    shared = new QueryClient();
  }
  signedIn = false;
  await show(<Profile />);
  expect(text()).not.toContain('Sign out');
});

test('the public profile shows what others see, and leads to the website to change it', async () => {
  const { default: PublicProfile } =
    await import('../src/ui/app/settings/public-profile');
  const went: unknown[] = [];
  let signedIn = true;
  answer = (name, given) => {
    if (name === 'settings.go') went.push(given);
    if (name === 'settings.facts')
      return { ok: true, value: { signedIn, isHere: false } };
    if (name === 'settings.publicProfile')
      return {
        ok: true,
        value: { name: 'Anna', handle: 'anna', bio: 'One\nTwo', picture: '' },
      };
    return { ok: false, why: 'failed' };
  };
  await show(<PublicProfile />);
  for (const one of ['Anna', '@anna', 'One\nTwo'])
    expect(text()).toContain(one);
  document
    .querySelector('button')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle();
  expect(went).toEqual([{ to: 'account', page: 'publicProfile' }]);
  root?.unmount();
  root = undefined;
  shared = new QueryClient();
  signedIn = false;
  await show(<PublicProfile />);
  expect(text()).not.toContain('Anna');
});

test('Security says what is on and where the account is signed in, and nothing it does not know', async () => {
  const { default: Security } = await import('../src/ui/app/settings/security');
  const browser = { kind: 'browser', name: 'Safari', system: 'iOS' };
  let factors: OwnAnswer = {
    ok: true,
    value: [{ name: 'My phone', addedAt: '' }],
  };
  answer = (name) => {
    if (name === 'settings.facts')
      return { ok: true, value: { signedIn: true, isHere: false } };
    if (name === 'settings.factors') return factors;
    if (name === 'settings.sessions')
      return {
        ok: true,
        value: {
          sessions: [
            { ...browser, kind: 'desktop-app', name: '', isCurrent: true },
            ...Array.from({ length: 11 }, () => browser),
          ].map((one) => ({ isCurrent: false, lastAt: '', ...one })),
          total: 12,
        },
      };
    return { ok: false, why: 'failed' };
  };
  await show(<Security />);
  for (const one of ['My phone', 'On', 'This app', '12 in total'])
    expect(text()).toContain(one);
  const shown = () => text().split('Safari').length - 1;
  expect(shown()).toBe(9);
  document
    .querySelector('button')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle();
  expect(shown()).toBe(11);
  root?.unmount();
  root = undefined;
  shared = new QueryClient();
  factors = { ok: false, why: 'failed' };
  await show(<Security />);
  expect(text()).toContain('Authenticator app—');
  expect(text()).toContain('Safari');
});

test('the plan page says what is paid and what is left, and never "Free" when it does not know', async () => {
  const { default: PlanAndBilling } =
    await import('../src/ui/app/settings/plan');
  let plan: OwnAnswer = {
    ok: true,
    value: {
      current: {
        ...{ name: 'Pro', cycle: 'year', seats: 3, until: '' },
        isEnding: false,
      },
      offered: [
        {
          ...{ name: 'Pro', isCurrent: true, isPerSeat: false },
          prices: [
            { cycle: 'month', cents: 1250 },
            { cycle: 'year', cents: 12000 },
          ],
        },
      ],
    },
  };
  answer = (name) => {
    if (name === 'settings.facts')
      return { ok: true, value: { signedIn: true, isHere: false } };
    if (name === 'settings.plan') return plan;
    if (name === 'settings.credits')
      return { ok: true, value: { left: 1500, total: 2000, until: '' } };
    return { ok: false, why: 'failed' };
  };
  await show(<PlanAndBilling />);
  for (const one of ['Yearly', 'Seats3', '1,500 of 2,000', 'Your plan'])
    expect(text()).toContain(one);
  expect(text()).toContain('$12.50 a month · $120 a year');
  root?.unmount();
  root = undefined;
  shared = new QueryClient();
  plan = { ok: false, why: 'failed' };
  await show(<PlanAndBilling />);
  expect(text()).toContain('1,500 of 2,000');
  expect(text()).not.toContain('Free');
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

test('with this Mac chosen, each page about the account works, and nothing is asked before it opens', async () => {
  const pages = {
    'settings.publicProfile': await import('../src/ui/app/settings/public-profile'),
    'settings.profile': await import('../src/ui/app/settings/account-security'),
    'settings.sessions': await import('../src/ui/app/settings/security'),
    'settings.plan': await import('../src/ui/app/settings/plan'),
  };
  const { useAccountAhead } =
    await import('../src/ui/app/settings/profile-query');
  const Ahead = () => {
    useAccountAhead();
    return null;
  };
  let isHere = true;
  answer = (name) =>
    name === 'settings.facts'
      ? { ok: true, value: { signedIn: true, isHere } }
      : { ok: false, why: 'failed' };
  const asked = () => heard.filter((name) => name !== 'settings.facts');
  const next = () => {
    root?.unmount();
    root = undefined;
    shared = new QueryClient();
    heard.length = 0;
  };
  heard.length = 0;
  await show(<Ahead />);
  expect(asked()).toEqual([]);
  for (const [name, { default: Page }] of Object.entries(pages)) {
    next();
    await show(<Page />);
    expect(asked()).toContain(name);
    expect(text()).not.toContain('Sign in');
  }
  isHere = false;
  next();
  await show(<Ahead />);
  expect(asked()).toHaveLength(6);
});

test('neither answer about the person outlives a change of account, seen or only asked for ahead', async () => {
  const { default: Account } =
    await import('../src/ui/app/settings/account-security');
  const { default: PublicProfile } =
    await import('../src/ui/app/settings/public-profile');
  const { useAccountAhead } =
    await import('../src/ui/app/settings/profile-query');
  const Both = () => {
    useAccountAhead();
    return (
      <>
        <Account />
        <PublicProfile />
      </>
    );
  };
  const of = (who: string, name: string): OwnAnswer => ({
    ok: true,
    value:
      name === 'settings.profile'
        ? { name: who, email: `${who}@example.invalid` }
        : {
            ...{ name: who, handle: `${who}-handle`, bio: `About ${who}` },
            picture: `data:image/png;base64,${who}`,
          },
  });
  const isAsked = (name: string) =>
    name === 'settings.profile' || name === 'settings.publicProfile';
  let person = (name: string): OwnAnswer | Promise<OwnAnswer> =>
    of('anna', name);
  answer = (name) => {
    if (name === 'settings.facts')
      return { ok: true, value: { signedIn: true, isHere: false } };
    return isAsked(name) ? person(name) : { ok: false, why: 'failed' };
  };
  const html = () => document.getElementById('root')?.innerHTML ?? '';
  await show(
    <SettingsSession>
      <Both />
    </SettingsSession>
  );
  for (const one of ['anna@', '@anna-handle', 'About anna', 'base64,anna'])
    expect(html()).toContain(one);
  // The next answers take their time. Until then nothing of before is there.
  const late = new Map(
    ['settings.profile', 'settings.publicProfile'].map((name) => [
      name,
      Promise.withResolvers<OwnAnswer>(),
    ])
  );
  person = (name) => late.get(name)?.promise ?? of('nobody', name);
  for (const run of [...clears]) run();
  expect(html()).not.toContain('anna');
  for (const run of [...changes]) run();
  await settle();
  expect(heard.filter(isAsked)).toHaveLength(4);
  expect(text()).toContain('Username—');
  expect(html()).not.toContain('anna');
  for (const [name, { resolve }] of late) resolve(of('ben', name));
  await settle();
  for (const one of ['ben@', '@ben-handle', 'About ben', 'base64,ben'])
    expect(html()).toContain(one);
  expect(html()).not.toContain('anna');
});
