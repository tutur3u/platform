import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { createHandler, type Env } from './worker';

function setup(admitted = true) {
  const satellite = vi.fn(async (_request: Request) => new Response('wiki'));
  const web = vi.fn(async (_request: Request) => new Response('web'));
  vi.stubGlobal('fetch', web);
  const env: Env = {
    PUBLIC_HOST: 'tuturuuu.com',
    PUBLIC_WIKI_RATE_LIMIT: { limit: async () => ({ success: true }) },
    ...withWebRest(),
    ...(admitted && {
      GATEWAY_MOUNTED_PATHS: '/wiki,/wiki/*',
      MOUNT_WIKI: { fetch: satellite },
    }),
  };
  const handle = createHandler({
    cache: () => ({
      async match() {
        return undefined;
      },
      async put() {},
    }),
    manifest,
    now: () => 0,
  });
  return {
    satellite,
    web,
    request: (path: string) =>
      handle(
        new Request(new URL(path, 'https://tuturuuu.com'), {
          headers: { 'CF-Connecting-IP': '192.0.2.10' },
        }),
        env
      ),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('Wiki mount', () => {
  it.each([
    '/wiki',
    '/wiki/acme',
    '/wiki/vi/acme/handbook/home/_edit',
    '/wiki/vi/acme.corp/handbook',
    '/wiki/en/p',
  ])('dispatches %s to the Wiki binding', async (path) => {
    const t = setup();
    const suffix = `${path}?ref=a%20b&ref=c`;
    expect((await t.request(suffix)).headers.get('x-gateway-cache')).toBe(
      'MOUNT'
    );
    expect(t.satellite.mock.lastCall?.[0].url).toBe(
      `https://tuturuuu.com${suffix}`
    );
    expect(t.web).not.toHaveBeenCalled();
  });

  it.each(['en', 'vi'])(
    'canonicalizes the %s root alias before dispatch',
    async (locale) => {
      const t = setup();
      const alias = await t.request(`/${locale}/wiki?ref=x&ref=y`);
      expect(alias.status).toBe(308);
      expect(alias.headers.get('Location')).toBe(
        `https://tuturuuu.com/wiki/${locale}?ref=x&ref=y`
      );
      expect(
        await (await t.request(alias.headers.get('Location')!)).text()
      ).toBe('wiki');
      expect(t.web).not.toHaveBeenCalled();
    }
  );

  it.each([
    '/wiki/s',
    '/wiki/p/ref/guide',
    '/wiki/lumen',
    '/en/wiki/lumen/en/install',
    '/vi/wiki/lumen/vi/install',
    '/wiki/tuturuuu',
    '/wiki/tuturuuu/platform/features/account-benefits',
    '/en/wiki/tuturuuu/platform/features/account-benefits',
    '/vi/wiki/s',
    '/en/wiki/p/ref/guide',
    '/workshops/edufest-2026/prep',
    '/acme/wiki/handbook/overview',
    '/api/v1/wiki/share/exchange',
    '/api/v1/workspaces/acme/wiki/spaces',
    '/wiki-team',
  ])('keeps %s in Web', async (path) => {
    const t = setup();
    expect(await (await t.request(path)).text()).toBe('web');
    expect(t.satellite).not.toHaveBeenCalled();
  });

  it.each([
    '/wiki//s',
    '/wiki//p/ref',
    '/wiki/%73',
    '/wiki/%70/ref',
    '/wiki/S',
    '/wiki/P/ref',
    '/wiki/p%2fref',
    '/wiki/s/%zz',
  ])('rejects ambiguous share paths at %s before dispatch', async (path) => {
    const t = setup();
    expect((await t.request(path)).status).toBe(400);
    expect(t.satellite).not.toHaveBeenCalled();
    expect(t.web).not.toHaveBeenCalled();
  });

  it('requires an admitted binding before dispatch or canonicalization', async () => {
    const t = setup(false);
    for (const path of ['/wiki', '/en/wiki', '/vi/wiki']) {
      expect(await (await t.request(path)).text()).toBe('web');
    }
  });
});

describe('Docs mount', () => {
  function docs(admitted = true) {
    const satellite = vi.fn(async (_request: Request) => new Response('docs'));
    const web = vi.fn(async (_request: Request) => new Response('web'));
    vi.stubGlobal('fetch', web);
    const env: Env = {
      PUBLIC_HOST: 'tuturuuu.com',
      ...withWebRest(),
      ...(admitted && {
        GATEWAY_MOUNTED_PATHS: '/docs,/docs/*',
        MOUNT_DOCS: { fetch: satellite },
      }),
    };
    const handle = createHandler({
      cache: () => ({
        async match() {
          return undefined;
        },
        async put() {},
      }),
      manifest,
      now: () => 0,
    });
    return {
      satellite,
      web,
      request: (path: string) =>
        handle(new Request(new URL(path, 'https://tuturuuu.com')), env),
    };
  }

  it.each([
    '/docs',
    '/docs/acme',
    '/docs/vi/acme/0b6f4a8e-8f0e-4b8f-9d5c-1c2a3b4c5d6e',
    '/docs/en/personal',
  ])('dispatches %s to the Docs binding', async (path) => {
    const t = docs();
    const suffix = `${path}?search=a%20b&ref=c`;
    expect((await t.request(suffix)).headers.get('x-gateway-cache')).toBe(
      'MOUNT'
    );
    expect(t.satellite.mock.lastCall?.[0].url).toBe(
      `https://tuturuuu.com${suffix}`
    );
    expect(t.web).not.toHaveBeenCalled();
  });

  it.each(['en', 'vi'])(
    'canonicalizes the %s root alias before dispatch',
    async (locale) => {
      const t = docs();
      const alias = await t.request(`/${locale}/docs?ref=x&ref=y`);
      expect(alias.status).toBe(308);
      expect(alias.headers.get('Location')).toBe(
        `https://tuturuuu.com/docs/${locale}?ref=x&ref=y`
      );
      expect(
        await (await t.request(alias.headers.get('Location')!)).text()
      ).toBe('docs');
      expect(t.web).not.toHaveBeenCalled();
    }
  );

  it.each([
    '/acme/documents',
    '/vi/acme/documents/doc-id',
    '/documents/doc-id',
    '/api/v1/workspaces/acme/documents',
    '/api/v1/workspaces/acme/documents/doc-id/realtime',
    '/docs-team',
  ])('keeps %s in Web', async (path) => {
    const t = docs();
    expect(await (await t.request(path)).text()).toBe('web');
    expect(t.satellite).not.toHaveBeenCalled();
  });

  // Docs has no Web carve-out beneath /docs, so the mounted-target check has
  // no share path to disambiguate and never answers 400 for this mount.
  it.each(['/docs//acme', '/docs/a%2fb', '/docs/%zz', '/docs/'])(
    'keeps the ambiguous spelling %s inside the Docs binding',
    async (path) => {
      const t = docs();
      const response = await t.request(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('docs');
      expect(t.web).not.toHaveBeenCalled();
    }
  );

  it.each(['/DOCS', '/Docs/acme', '/EN/docs', '/en//docs', '/en/%64ocs'])(
    'leaves the non-canonical alias %s with Web, never the binding',
    async (path) => {
      const t = docs();
      expect(await (await t.request(path)).text()).toBe('web');
      expect(t.satellite).not.toHaveBeenCalled();
    }
  );

  it('rejects ambiguous Wiki share spellings with 400 beside an admitted Docs mount', async () => {
    const satellite = vi.fn(async () => new Response('mounted'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('web'))
    );
    const handle = createHandler({
      cache: () => ({
        async match() {
          return undefined;
        },
        async put() {},
      }),
      manifest,
      now: () => 0,
    });
    const env: Env = {
      PUBLIC_HOST: 'tuturuuu.com',
      PUBLIC_WIKI_RATE_LIMIT: { limit: async () => ({ success: true }) },
      ...withWebRest(),
      GATEWAY_MOUNTED_PATHS: '/docs,/docs/*,/wiki,/wiki/*',
      MOUNT_DOCS: { fetch: satellite },
      MOUNT_WIKI: { fetch: satellite },
    };
    for (const path of ['/wiki//s', '/wiki/%73', '/wiki/S']) {
      const response = await handle(
        new Request(new URL(path, 'https://tuturuuu.com'), {
          headers: { 'CF-Connecting-IP': '192.0.2.10' },
        }),
        env
      );
      expect(response.status, path).toBe(400);
    }
    expect(satellite).not.toHaveBeenCalled();
  });

  it('keeps the Documents entry in Web until the binding is admitted', async () => {
    const t = docs(false);
    for (const path of ['/docs', '/en/docs', '/vi/docs', '/docs/acme']) {
      expect(await (await t.request(path)).text(), path).toBe('web');
    }
  });
});

const ITEM = '00000000-0000-4000-8000-000000000001';

function setupOffice(admitted: readonly ('slides' | 'sheets')[]) {
  const slides = vi.fn(async (_request: Request) => new Response('slides'));
  const sheets = vi.fn(async (_request: Request) => new Response('sheets'));
  const web = vi.fn(async (_request: Request) => new Response('web'));
  vi.stubGlobal('fetch', web);
  const env: Env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: admitted
      .flatMap((app) => [`/${app}`, `/${app}/*`])
      .join(','),
    ...(admitted.includes('slides') && { MOUNT_SLIDES: { fetch: slides } }),
    ...(admitted.includes('sheets') && { MOUNT_SHEETS: { fetch: sheets } }),
  };
  const handle = createHandler({
    cache: () => ({
      async match() {
        return undefined;
      },
      async put() {},
    }),
    manifest,
    now: () => 0,
  });
  return {
    slides,
    sheets,
    web,
    request: (path: string) =>
      handle(new Request(new URL(path, 'https://tuturuuu.com')), env),
  };
}

describe('Slides and Sheets mounts', () => {
  it.each([
    ['slides', '/slides'],
    ['slides', '/slides/acme'],
    ['slides', '/slides/en/acme/new'],
    ['slides', `/slides/vi/acme/${ITEM}/present`],
    ['sheets', '/sheets'],
    ['sheets', '/sheets/personal'],
    ['sheets', `/sheets/vi/acme/${ITEM}`],
  ] as const)('dispatches %s path %s to its binding', async (app, path) => {
    const t = setupOffice(['slides', 'sheets']);
    const suffix = `${path}?slide=2&ref=a%20b&ref=c`;
    expect((await t.request(suffix)).headers.get('x-gateway-cache')).toBe(
      'MOUNT'
    );
    expect(t[app].mock.lastCall?.[0].url).toBe(`https://tuturuuu.com${suffix}`);
    expect(t[app === 'slides' ? 'sheets' : 'slides']).not.toHaveBeenCalled();
    expect(t.web).not.toHaveBeenCalled();
  });

  it.each([
    ['slides', 'en'],
    ['slides', 'vi'],
    ['sheets', 'en'],
    ['sheets', 'vi'],
  ] as const)(
    'canonicalizes the %s %s root alias before dispatch',
    async (app, locale) => {
      const t = setupOffice(['slides', 'sheets']);
      const alias = await t.request(`/${locale}/${app}?ref=x&ref=y`);
      expect(alias.status).toBe(308);
      expect(alias.headers.get('Location')).toBe(
        `https://tuturuuu.com/${app}/${locale}?ref=x&ref=y`
      );
      expect(
        await (await t.request(alias.headers.get('Location')!)).text()
      ).toBe(app);
      expect(t.web).not.toHaveBeenCalled();
    }
  );

  it.each([
    '/acme/office/slides',
    `/vi/acme/office/slides/${ITEM}/present?slide=2`,
    '/acme/office/sheets/new',
    '/acme/slides',
    '/api/v1/workspaces/acme/office/items',
    '/api/v1/workspaces/acme/office/context?kind=slides',
    '/api/v1/workspaces/acme/slides',
    '/slides-team',
    '/sheetsy',
  ])('keeps %s in Web', async (path) => {
    const t = setupOffice(['slides', 'sheets']);
    expect(await (await t.request(path)).text()).toBe('web');
    expect(t.slides).not.toHaveBeenCalled();
    expect(t.sheets).not.toHaveBeenCalled();
  });

  it.each([
    '/en//slides',
    '/EN/slides',
    '/vi/slides//',
    '/en//sheets',
    '/VI/sheets',
    '/%73lides/acme',
    '/SLIDES/acme',
    '/Sheets',
    '/slides/%2e%2e/acme',
  ])(
    'never dispatches the ambiguous spelling %s to a satellite',
    async (path) => {
      const t = setupOffice(['slides', 'sheets']);
      const response = await t.request(path);
      expect(response.headers.get('Location')).toBeNull();
      expect(t.slides).not.toHaveBeenCalled();
      expect(t.sheets).not.toHaveBeenCalled();
    }
  );

  it('requires each admitted binding before dispatch or canonicalization', async () => {
    const t = setupOffice(['sheets']);
    for (const path of [
      '/slides',
      '/slides/acme',
      '/en/slides',
      '/vi/slides',
    ]) {
      expect(await (await t.request(path)).text()).toBe('web');
    }
    expect(await (await t.request('/sheets/acme')).text()).toBe('sheets');
    expect(t.slides).not.toHaveBeenCalled();
  });

  it.each(['docs', 'sheets', 'slides'])(
    'switches the %s apex mount through a single gateway version and rejects alias hosts',
    async (app) => {
      const web = vi.fn(async () => new Response('web'));
      vi.stubGlobal('fetch', web);
      const mounted = vi.fn(
        async (request: Request) => new Response(request.url)
      );
      const handle = createHandler({
        cache: () => ({
          async match() {
            return undefined;
          },
          async put() {},
        }),
        manifest,
        now: () => 0,
      });
      const baseEnv: Env = {
        PUBLIC_HOST: 'tuturuuu.com',
        ...withWebRest(),
      };
      const active = {
        ...baseEnv,
        GATEWAY_MOUNTED_PATHS: `/${app},/${app}/*`,
        [`MOUNT_${app.toUpperCase()}`]: { fetch: mounted },
      } as unknown as Env;

      for (const path of [
        `/${app}`,
        `/${app}?x=1&x=%20`,
        `/${app}/assets/chunk.js?x=1`,
      ]) {
        const url = `https://tuturuuu.com${path}`;
        const routed = await handle(new Request(url), active);
        expect(routed.headers.get('x-gateway-cache')).toBe('MOUNT');
        expect(await routed.text()).toBe(url);

        const restored = await handle(new Request(url), baseEnv);
        expect(await restored.text()).toBe('web');
      }

      const alias = await handle(
        new Request(`https://${app}.tuturuuu.com/`),
        active
      );
      expect(alias.status).toBe(503);
    }
  );
});
