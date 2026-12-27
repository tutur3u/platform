import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { Event, parseHTML } from 'linkedom';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { en } from '../src/ui/app/texts/cms';
import { I18nProvider } from '../src/ui/i18n';

// The page finds its place in the address, and that file reads the address of its document when it is loaded.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { hash: '' },
});
const { CmsView } = await import('../src/ui/routes/cms');
const { usePlace } = await import('../src/ui/app/place');
Reflect.deleteProperty(globalThis, 'location');

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body></body></html>'
);

interface Item {
  id: string;
  kind: 'cms-collection' | 'cms-entry';
  title: string;
  parent: string | null;
  changed_at: number;
  deleted_at: number | null;
  content: string;
}
const section = (id: string, title: string): Item => ({
  id,
  title,
  kind: 'cms-collection',
  parent: null,
  changed_at: 1,
  deleted_at: null,
  content: JSON.stringify({
    format: 1,
    slug: id,
    type: 'custom',
    description: '',
    body: false,
    fields: [],
  }),
});
const entry = (id: string, title: string, parent: string): Item => ({
  id,
  title,
  kind: 'cms-entry',
  parent,
  changed_at: 1,
  deleted_at: null,
  content: JSON.stringify({
    format: 1,
    slug: id,
    subtitle: '',
    summary: '',
    body: '',
    profile_data: {},
    metadata: {},
  }),
});

/** What this Mac keeps, for one test. */
let kept = new Map<string, Item>();
let isFull = false;
/** A read of this one waits until the test lets it go. */
let slow: { id: string; asked: boolean; gate: Promise<void> } | undefined;
const rows = (kind: Item['kind']) =>
  [...kept.values()]
    .filter((one) => one.kind === kind && one.deleted_at === null)
    .map(({ id, title, parent, changed_at }) => ({
      id,
      title,
      line: id,
      parent,
      changed_at,
    }));
async function call(name: string, given: object): Promise<OwnAnswer> {
  const { kind, id, fields } = given as {
    kind: string;
    id: string;
    fields: { title: string; content: object };
  };
  if (name === 'cmsCollections')
    return { ok: true, value: rows('cms-collection') };
  if (name === 'cmsEntries') return { ok: true, value: rows('cms-entry') };
  const found = kept.get(id);
  if (name === 'read') {
    if (slow?.id === id) {
      slow.asked = true;
      await slow.gate;
    }
    return { ok: true, value: found?.kind === kind ? { ...found } : null };
  }
  if (name === 'changeSeen' && found) {
    if (isFull) return { ok: false, why: 'full' };
    const next = {
      ...found,
      title: fields.title,
      content: JSON.stringify(fields.content),
      changed_at: found.changed_at + 1,
    };
    kept.set(id, next);
    return { ok: true, value: next };
  }
  return { ok: false, why: 'failed' };
}

const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLFormElement: window.HTMLFormElement,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: number) => clearTimeout(timer),
  scrollTo: () => {},
  // The made-up window looks here for what it doesn't have.
  tuturuuu: { call, onChange: () => () => {}, onSave: () => () => {} },
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
});
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits for it, for three seconds at most. The test then says what is there. */
async function until(is: () => boolean) {
  for (let turn = 0; turn < 150 && !is(); turn++) await pause(20);
  // What comes right after it is seen too.
  await pause(60);
}

/** The page at this address, with two sections and what is in them. With `leaves` it goes when another app is open. */
async function open(address: string, leaves = false) {
  kept = new Map(
    [
      section('tea', 'Tea notes'),
      section('cakes', 'Cake notes'),
      entry('oolong', 'Oolong harvest', 'tea'),
      entry('sencha', 'Sencha morning', 'tea'),
      entry('carrot', 'Carrot cake', 'cakes'),
    ].map((one) => [one.id, one])
  );
  isFull = false;
  slow = undefined;
  // It looks for the page as soon as it is loaded.
  const { createRoot } = await import('react-dom/client');
  const box = document.createElement('div');
  document.body.append(box);
  const history = createMemoryHistory({ initialEntries: [address] });
  function Place() {
    const [app] = usePlace();
    return leaves && app !== 'cms' ? null : <CmsView />;
  }
  // One route for every address, as in the app.
  const all = createRootRoute({ component: Place });
  const any = createRoute({ getParentRoute: () => all, path: '/$' });
  const router = createRouter({
    routeTree: all.addChildren([any]),
    history,
    isServer: false,
    origin: 'http://localhost',
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'always' } },
  });
  const root = createRoot(box as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>
    </I18nProvider>
  );
  const field = () =>
    box.querySelector(`input[aria-label="${en['cms.title']}"]`);
  const now = () => ({
    address: history.location.pathname,
    section: box.querySelector('h1')?.textContent,
    entry: field()?.getAttribute('value') ?? null,
  });
  await until(() => box.querySelector('ul button') !== null);
  return {
    history,
    now,
    /** Until it shows this, or for three seconds. */
    async shows(what: ReturnType<typeof now>) {
      const wanted = JSON.stringify(what);
      await until(() => JSON.stringify(now()) === wanted);
      expect(now()).toEqual(what);
    },
    /** A search hit, or a link. */
    go: (to: string) => history.push(to),
    click(title: string) {
      const row = [...box.querySelectorAll('ul button')].find((one) =>
        one.textContent?.includes(title)
      );
      if (!row) throw new Error(`No row ${title}`);
      row.dispatchEvent(new Event('click', { bubbles: true }) as never);
    },
    /** As React hears it: the made-up field has no keyboard. */
    type(title: string) {
      const input = field() as unknown as Record<
        string,
        { onChange: (event: object) => void }
      >;
      const props = Object.keys(input).find((key) =>
        key.startsWith('__reactProps$')
      );
      if (!props) throw new Error('No field to type in');
      input[props]!.onChange({ target: { value: title } });
    },
    async close() {
      root.unmount();
      await pause(0);
      box.remove();
    },
  };
}
const oolong = {
  address: '/cms/oolong',
  section: 'Tea notes',
  entry: 'Oolong harvest',
};
const carrot = {
  address: '/cms/carrot',
  section: 'Cake notes',
  entry: 'Carrot cake',
};
/** Those that were looked at. A new message can take the place of an old one, so their number says nothing. */
let heard = new Set<object>();
const news = () => toast.getHistory().filter((one) => !heard.has(one));
/** The messages since the last look. */
function said() {
  const all = news();
  heard = new Set(toast.getHistory());
  return all.map((one) => ('title' in one ? one.title : undefined));
}
/** The next read of this one waits, until the answer is called. */
function holdBack(id: string) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  slow = { id, asked: false, gate };
  return release;
}
const isAsked = () => slow?.asked === true;

test('an address opens its entry in its section, or the section alone', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  cms.go('/cms/carrot');
  await cms.shows(carrot);
  cms.go('/cms/tea');
  await cms.shows({ address: '/cms/tea', section: 'Tea notes', entry: null });
  await cms.close();
});

test('a click writes the address, so the same hit works again', async () => {
  const cms = await open('/cms');
  await cms.shows({
    address: '/cms',
    section: en['cms.sections'],
    entry: null,
  });
  const steps = cms.history.length;
  cms.click('Tea notes');
  await cms.shows({ address: '/cms/tea', section: 'Tea notes', entry: null });
  cms.click('Sencha morning');
  await cms.shows({
    address: '/cms/sencha',
    section: 'Tea notes',
    entry: 'Sencha morning',
  });
  // "Back" leaves the app as before, and doesn't walk through every click.
  expect(cms.history.length).toBe(steps);
  cms.go('/cms/oolong');
  await cms.shows(oolong);
  cms.click('Sencha morning');
  await cms.shows({
    address: '/cms/sencha',
    section: 'Tea notes',
    entry: 'Sencha morning',
  });
  cms.go('/cms/oolong');
  await cms.shows(oolong);
  await cms.close();
});

test('what was typed is saved before a hit opens', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  cms.type('Oolong, typed just now');
  cms.go('/cms/carrot');
  await cms.shows(carrot);
  expect(kept.get('oolong')?.title).toBe('Oolong, typed just now');
  await cms.close();
});

test('what can not be saved stays open, with its address', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  isFull = true;
  said();
  cms.type('Oolong without room');
  cms.go('/cms/carrot');
  await until(() => news().length > 0);
  expect(said()).toEqual([en['cms.notSaved']]);
  await cms.shows({ ...oolong, entry: 'Oolong without room' });
  // The hit waits for nothing: with room again, the next one works.
  isFull = false;
  cms.go('/cms/carrot');
  await cms.shows(carrot);
  expect(kept.get('oolong')?.title).toBe('Oolong without room');
  await cms.close();
});

test('an entry that was deleted says so, and the page stays', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  kept.set('carrot', { ...kept.get('carrot')!, deleted_at: 5 });
  said();
  for (const gone of ['carrot', 'never-there']) {
    cms.go(`/cms/${gone}`);
    await until(() => news().length > 0);
    expect(said()).toEqual([en['cms.notThere']]);
    await cms.shows(oolong);
  }
  await cms.close();
});

test('the last click wins over a hit that is still being read', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  const release = holdBack('carrot');
  cms.go('/cms/carrot');
  await until(isAsked);
  expect(isAsked()).toBe(true);
  cms.click('Sencha morning');
  const sencha = {
    address: '/cms/sencha',
    section: 'Tea notes',
    entry: 'Sencha morning',
  };
  await cms.shows(sencha);
  release();
  await pause(200);
  expect(cms.now()).toEqual(sencha);
  await cms.close();
});

test('a hit that is still being read brings nobody back from another app', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  const release = holdBack('carrot');
  cms.go('/cms/carrot');
  await until(isAsked);
  cms.go('/docs/some-doc');
  await until(() => cms.now().address === '/docs/some-doc');
  release();
  await pause(200);
  expect(cms.now()).toEqual({ ...oolong, address: '/docs/some-doc' });
  await cms.close();
});

test('what is typed while a hit is still being read is saved too', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  const release = holdBack('carrot');
  cms.go('/cms/carrot');
  await until(isAsked);
  expect(isAsked()).toBe(true);
  cms.type('Oolong, typed meanwhile');
  release();
  await cms.shows(carrot);
  expect(kept.get('oolong')?.title).toBe('Oolong, typed meanwhile');
  await cms.close();
});

test('without room, what is typed while a hit is being read stays', async () => {
  const cms = await open('/cms/oolong');
  await cms.shows(oolong);
  const release = holdBack('carrot');
  cms.go('/cms/carrot');
  await until(isAsked);
  expect(isAsked()).toBe(true);
  isFull = true;
  said();
  cms.type('Oolong, no room meanwhile');
  release();
  await until(() => news().length > 0);
  expect(said()).toEqual([en['cms.notSaved']]);
  await cms.shows({ ...oolong, entry: 'Oolong, no room meanwhile' });
  expect(kept.get('oolong')?.title).toBe('Oolong harvest');
  await cms.close();
});

test('a page that was left writes no address over the next one', async () => {
  const cms = await open('/cms/oolong', true);
  await cms.shows(oolong);
  const release = holdBack('carrot');
  cms.go('/cms/carrot');
  await until(isAsked);
  expect(isAsked()).toBe(true);
  cms.go('/docs/some-doc');
  await until(() => cms.now().section === undefined);
  expect(cms.now().section).toBeUndefined();
  cms.go('/cms/sencha');
  const sencha = {
    address: '/cms/sencha',
    section: 'Tea notes',
    entry: 'Sencha morning',
  };
  await cms.shows(sencha);
  release();
  await pause(200);
  expect(cms.now()).toEqual(sencha);
  await cms.close();
});
