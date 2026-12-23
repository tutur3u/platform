import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOfflineWorker } from './create-offline-worker';
import type { ServiceWorkerConfig } from './types';

const ORIGIN = 'https://tuturuuu.test';
const RUNTIME = 'tuturuuu-offline-runtime-v1';
const stores = new Map<string, Map<string, Response>>();
const network = vi.fn();
const href = (value: Request | string) =>
  new URL(typeof value === 'string' ? value : value.url, ORIGIN).href;
function store(name: string) {
  const entries = stores.get(name) ?? new Map<string, Response>();
  stores.set(name, entries);
  return entries;
}

beforeEach(() => {
  stores.clear();
  network.mockReset();
  network.mockImplementation(async () => new Response('network'));
  vi.stubGlobal('fetch', network);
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
});

function boot(config: ServiceWorkerConfig = {}) {
  const listeners = new Map<string, (event: unknown) => void>();
  vi.stubGlobal('self', {
    location: { origin: ORIGIN },
    __TUTURUUU_PRECACHE_MANIFEST: [`${ORIGIN}/~offline`],
    registration: { scope: `${ORIGIN}/` },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (name: string, callback: (event: unknown) => void) =>
      listeners.set(name, callback),
  });
  createOfflineWorker({
    cacheNavigations: false,
    navigationPreload: false,
    ...config,
  }).addEventListeners();
  return {
    async activate() {
      const work: Promise<unknown>[] = [];
      listeners.get('activate')!({
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      });
      await Promise.all(work);
    },
    /** Sends one request; `null` means the browser handles it itself. */
    async request(path: string, init: Record<string, unknown> = {}) {
      const work: Promise<unknown>[] = [];
      const respondWith = vi.fn();
      listeners.get('fetch')!({
        request: {
          url: `${ORIGIN}${path}`,
          method: 'GET',
          mode: 'no-cors',
          destination: 'image',
          ...init,
        },
        respondWith,
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      });
      const response = respondWith.mock.calls[0]
        ? ((await respondWith.mock.calls[0][0]) as Response)
        : null;
      await Promise.all(work);
      return response;
    },
  };
}

const answer = (body: string, extra: Record<string, unknown> = {}) =>
  Object.defineProperties(
    new Response(body),
    Object.fromEntries(
      Object.entries(extra).map(([name, value]) => [name, { value }])
    )
  );

describe('what the runtime cache stores', () => {
  it.each([
    '/api/example.png',
    '/app/api/example.png',
    '/app/section/api/example.png',
    '/_next/image?url=%2Fa.png&w=64',
    '/_f/dashboard/_next/image?url=%2Fa.png',
  ])('leaves %s to the browser', async (path) => {
    const worker = boot({
      additionalCaching: [{ matcher: /./u, strategy: 'cache-first' }],
    });
    store(RUNTIME).set(`${ORIGIN}${path}`, new Response('cached'));
    expect(await worker.request(path)).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it.each(['no-store', 'private, max-age=300', 'max-age=0, No-Store'])(
    'answers but does not store a response marked %s',
    async (value) => {
      const worker = boot();
      network.mockResolvedValue(
        new Response('image', { headers: { 'Cache-Control': value } })
      );
      const response = await worker.request('/media/a.png');
      expect(await response?.text()).toBe('image');
      expect(store(RUNTIME).size).toBe(0);
    }
  );

  it.each([
    ['redirected', { redirected: true }],
    ['opaque', { ok: false, status: 0, type: 'opaque' }],
  ])('answers but does not store a %s response', async (_, extra) => {
    const worker = boot();
    network.mockResolvedValue(answer('image', extra));
    expect(await worker.request('/media/a.png')).not.toBeNull();
    expect(store(RUNTIME).size).toBe(0);
  });

  it('applies the same limits to custom rules', async () => {
    const worker = boot({
      additionalCaching: [
        { matcher: /./u, strategy: 'network-first', cacheName: 'custom' },
      ],
    });
    network.mockResolvedValue(
      new Response('x', { headers: { 'Cache-Control': 'private' } })
    );
    await worker.request('/media/a.png');
    expect(store('custom').size).toBe(0);
  });

  it('stores public files, including one marked public', async () => {
    const worker = boot();
    network.mockImplementation(
      async () =>
        new Response('x', {
          headers: { 'Cache-Control': 'public, max-age=60' },
        })
    );
    await worker.request('/media/a.png');
    await worker.request('/apiary.png');
    expect([...store(RUNTIME).keys()]).toEqual([
      `${ORIGIN}/media/a.png`,
      `${ORIGIN}/apiary.png`,
    ]);
  });

  it('keeps only build assets and icons with staticAssetsOnly', async () => {
    const worker = boot({ staticAssetsOnly: true });
    for (const path of [
      '/_next/static/a.js',
      '/_f/dashboard/_next/static/b.js',
      '/favicon.ico',
      '/media/a.png',
      '/someone/_next/static/c.png',
    ])
      await worker.request(path);
    expect([...store(RUNTIME).keys()]).toEqual([
      `${ORIGIN}/_next/static/a.js`,
      `${ORIGIN}/_f/dashboard/_next/static/b.js`,
      `${ORIGIN}/favicon.ico`,
    ]);
  });
});

describe('when the runtime cache is emptied', () => {
  const fill = () => {
    store(RUNTIME).set(`${ORIGIN}/media/a.png`, new Response('a'));
    store('meet-runtime-v1').set(`${ORIGIN}/meet/a.png`, new Response('a'));
    store('tuturuuu-offline-precache-x').set(
      `${ORIGIN}/~offline`,
      new Response('Offline')
    );
  };

  it('starts each worker version empty', async () => {
    fill();
    await boot().activate();
    expect(stores.has(RUNTIME)).toBe(false);
    expect(stores.has('meet-runtime-v1')).toBe(true);
  });

  it.each([
    ['POST', '/api/auth/logout'],
    ['GET', '/api/auth/logout'],
    ['POST', '/api/auth/logout/'],
    ['POST', '/meet/api/auth/logout'],
    ['POST', '/mastermind/api/auth/logout'],
    ['POST', '/api/v1/auth/accounts/logout'],
    ['POST', '/api/v1/auth/accounts/logout-all'],
    ['POST', '/api/v1/auth/accounts/switch'],
    ['DELETE', '/api/v1/auth/accounts/0f8b'],
  ])('is emptied by %s %s, keeping the precache', async (method, path) => {
    fill();
    const worker = boot({
      bypassPathPrefixes: ['/meet'],
      strictBypassPathPrefixes: ['/mastermind'],
    });
    expect(
      await worker.request(path, { method, mode: 'cors', destination: '' })
    ).toBeNull();
    expect(stores.has(RUNTIME)).toBe(false);
    expect(stores.has('meet-runtime-v1')).toBe(true);
    expect(stores.has('tuturuuu-offline-precache-x')).toBe(true);
  });

  it.each([
    ['GET', '/api/v1/auth/accounts'],
    ['PATCH', '/api/v1/auth/accounts/current'],
    ['POST', '/api/v1/tasks'],
  ])('is kept by %s %s', async (method, path) => {
    fill();
    await boot().request(path, { method, mode: 'cors', destination: '' });
    expect(stores.has(RUNTIME)).toBe(true);
  });

  it('finishes activation when the cache cannot be deleted', async () => {
    const worker = boot();
    vi.spyOn(caches, 'delete').mockRejectedValue(new Error('unavailable'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(worker.activate()).resolves.toBeUndefined();
  });
});
