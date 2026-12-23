import { beforeEach, expect, it, vi } from 'vitest';

// Runs the shipped worker entry against an in-memory Cache Storage.
const ORIGIN = 'https://tuturuuu.com';
const listeners = new Map<string, Array<(event: unknown) => void>>();
const stores = new Map<string, Map<string, Response>>();
const href = (value: Request | string) =>
  new URL(typeof value === 'string' ? value : value.url, ORIGIN).href;
let body = 'first';
let online = true;

/** Browsers resolve relative worker URLs against the origin; Node does not. */
class BrowserRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, ORIGIN) : input, init);
  }
}

function store(name: string) {
  const entries = stores.get(name) ?? new Map<string, Response>();
  stores.set(name, entries);
  return entries;
}
const storedUrls = () => [...stores.values()].flatMap((s) => [...s.keys()]);

beforeEach(async () => {
  listeners.clear();
  stores.clear();
  body = 'first';
  online = true;
  vi.resetModules();
  vi.stubGlobal('self', {
    location: { origin: ORIGIN },
    __TUTURUUU_PRECACHE_MANIFEST: [`${ORIGIN}/~offline`],
    registration: { scope: `${ORIGIN}/` },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (name: string, callback: (event: unknown) => void) =>
      listeners.set(name, [...(listeners.get(name) ?? []), callback]),
  });
  vi.stubGlobal('caches', {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => ({
      put: async (request: Request | string, response: Response) => {
        store(name).set(href(request), response);
      },
      match: async (request: Request | string) =>
        store(name).get(href(request))?.clone(),
      keys: async () => [...store(name).keys()].map((url) => new Request(url)),
      delete: async (request: Request | string) =>
        store(name).delete(href(request)),
    }),
  });
  vi.stubGlobal('Request', BrowserRequest);
  vi.stubGlobal('fetch', async (input: Request | string) => {
    if (!online) throw new Error('offline');
    if (href(input) === `${ORIGIN}/~offline`)
      return new Response('Offline page');
    return new Response(body);
  });
  await import('./sw');
});

async function lifecycle(name: 'install' | 'activate') {
  const work: Promise<unknown>[] = [];
  for (const listener of listeners.get(name)!)
    listener({ waitUntil: (promise: Promise<unknown>) => work.push(promise) });
  await Promise.all(work);
}

/** What the page receives; requests the worker leaves alone go to fetch. */
async function load(path: string, init: Record<string, unknown> = {}) {
  const work: Promise<unknown>[] = [];
  let response: Promise<Response> | undefined;
  const request = {
    url: `${ORIGIN}${path}`,
    method: 'GET',
    mode: 'no-cors',
    destination: 'image',
    ...init,
  };
  for (const listener of listeners.get('fetch')!)
    listener({
      request,
      respondWith: (value: Promise<Response>) => {
        response = value;
      },
      waitUntil: (promise: Promise<unknown>) => work.push(promise),
    });
  const text = await (await (response ?? fetch(request.url))).text();
  await Promise.all(work);
  return text;
}

const PATHS = [
  '/api/example.png',
  '/app/api/example.png',
  '/_next/image?url=%2Fexample.png&w=64&q=75',
  '/media/example.png',
];

it('leaves API and optimized images to the network', async () => {
  for (const path of PATHS) expect(await load(path)).toBe('first');
  expect(storedUrls()).toEqual([]);

  await load('/api/auth/logout', { method: 'POST', destination: '' });
  body = 'second';
  for (const path of PATHS) expect(await load(path)).toBe('second');
});

it('starts empty after activation and after an account change', async () => {
  const entry = `${ORIGIN}/example.png`;
  store('tuturuuu-offline-runtime-v1').set(entry, new Response('first'));
  await lifecycle('activate');
  expect(storedUrls()).not.toContain(entry);

  await load('/_next/static/a.js', { destination: 'script' });
  expect(storedUrls()).toContain(`${ORIGIN}/_next/static/a.js`);
  await load('/api/v1/auth/accounts/switch', { method: 'POST' });
  expect(storedUrls()).not.toContain(`${ORIGIN}/_next/static/a.js`);
});

it('still shows the offline page after an update and a sign-out', async () => {
  await lifecycle('install');
  await lifecycle('activate');
  await load('/api/auth/logout', { method: 'POST', destination: '' });
  online = false;
  expect(await load('/personal', { mode: 'navigate' })).toBe('Offline page');
});

const RETIRED = [
  'apis',
  'cross-origin',
  'google-fonts-stylesheets',
  'google-fonts-webfonts',
  'next-data',
  'next-image',
  'next-static-js-assets',
  'others',
  'pages',
  'pages-rsc',
  'pages-rsc-prefetch',
  'serwist-precache-v2-https://tuturuuu.com/',
  'static-audio-assets',
  'static-data-assets',
  'static-font-assets',
  'static-image-assets',
  'static-js-assets',
  'static-style-assets',
  'static-video-assets',
];
const KEPT = [
  'calendar-precache-a',
  'calendar-runtime-v1',
  'meet-runtime-v1',
  'my-pages',
  'pages-v2',
  'tasks-runtime-v1',
];

function stubDatabases(outcome: 'onsuccess' | 'onerror' | 'onblocked') {
  const deleteDatabase = vi.fn((_name: string) => {
    const request: Record<string, (() => void) | undefined> = {};
    queueMicrotask(() => request[outcome]?.());
    return request;
  });
  vi.stubGlobal('indexedDB', { deleteDatabase });
  return deleteDatabase;
}

it('removes only the storage names this app no longer uses', async () => {
  const deleteDatabase = stubDatabases('onsuccess');
  await lifecycle('install');
  for (const name of [...RETIRED, ...KEPT]) store(name);
  await lifecycle('activate');
  const names = [...stores.keys()];
  expect(
    names.filter((name) => !name.startsWith('tuturuuu-offline-precache-'))
  ).toEqual(KEPT);
  expect(names).toHaveLength(KEPT.length + 1);
  expect(deleteDatabase.mock.calls).toEqual([['serwist-expiration']]);
});

it.each(['onerror', 'onblocked'] as const)(
  'finishes activation when the database reports %s',
  async (outcome) => {
    stubDatabases(outcome);
    await expect(lifecycle('activate')).resolves.toBeUndefined();
  }
);

it('finishes activation when the database never answers', async () => {
  vi.stubGlobal('indexedDB', { deleteDatabase: () => ({}) });
  vi.useFakeTimers();
  try {
    const finished = vi.fn();
    void lifecycle('activate').then(finished);
    await vi.advanceTimersByTimeAsync(2999);
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('finishes activation when one cache cannot be removed', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const remove = caches.delete;
  vi.spyOn(caches, 'delete').mockImplementation(async (name) => {
    if (name === 'apis') throw new Error('unavailable');
    return remove(name);
  });
  for (const name of RETIRED) store(name);
  await expect(lifecycle('activate')).resolves.toBeUndefined();
  expect([...stores.keys()]).toEqual(['apis']);
  expect(warn).toHaveBeenCalledTimes(2);
});
