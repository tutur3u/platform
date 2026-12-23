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
    __TUTURUUU_PRECACHE_MANIFEST: [`${ORIGIN}/calendar/offline.html`],
    registration: { scope: `${ORIGIN}/calendar/` },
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
    if (href(input) === `${ORIGIN}/calendar/offline.html`)
      return new Response('Offline page');
    return new Response(body);
  });
  await import('./offline-worker');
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
  store('calendar-runtime-v1').set(entry, new Response('first'));
  await lifecycle('activate');
  expect(storedUrls()).not.toContain(entry);

  await load('/calendar/assets/app-Ab12Cd34.js', { destination: 'script' });
  expect(storedUrls()).toContain(`${ORIGIN}/calendar/assets/app-Ab12Cd34.js`);
  await load('/api/v1/auth/accounts/switch', { method: 'POST' });
  expect(storedUrls()).not.toContain(
    `${ORIGIN}/calendar/assets/app-Ab12Cd34.js`
  );
});

it('still shows the offline page after an update and a sign-out', async () => {
  await lifecycle('install');
  await lifecycle('activate');
  await load('/api/auth/logout', { method: 'POST', destination: '' });
  online = false;
  expect(await load('/calendar/personal', { mode: 'navigate' })).toBe(
    'Offline page'
  );
});
