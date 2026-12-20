// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { attachBootHandoff } from './boot-handoff';

const BOOT_SOURCE = readFileSync(
  resolve(__dirname, '../../../packages/roadmap-core/src/boot/roadmap-boot.js'),
  'utf8'
);

function createSandbox(initialHref = 'https://tuturuuu.com/roadmap') {
  class FakeHTMLAnchorElement {}
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const assigned: string[] = [];
  const sandboxWindow: {
    __roadmapBoot?: { ready?: (navigate: (href: string) => void) => void };
    location: { origin: string; href: string; assign: (url: string) => void };
    localStorage: { getItem: () => null };
    requestIdleCallback: () => void;
  } = {
    location: {
      origin: 'https://tuturuuu.com',
      href: initialHref,
      assign: (url: string) => assigned.push(url),
    },
    localStorage: { getItem: () => null },
    requestIdleCallback: () => {},
  };

  const context = {
    URL,
    HTMLAnchorElement: FakeHTMLAnchorElement,
    navigator: {},
    document: {
      readyState: 'complete',
      addEventListener() {},
      documentElement: {
        setAttribute() {},
        getAttribute: () => 'sorbet',
        removeAttribute() {},
      },
      head: { append() {} },
      querySelectorAll: () => [],
      querySelector: () => ({
        getAttribute: () => '/roadmap/assets/index-Abcd1234.js',
      }),
      createElement: () => ({}),
    },
    window: sandboxWindow,
    addEventListener: (type: string, fn: (event: unknown) => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener() {},
    requestAnimationFrame() {},
    setTimeout: () => 1,
    clearTimeout() {},
    PerformanceObserver: class {
      static supportedEntryTypes = [];
      observe() {}
      disconnect() {}
    },
    __import: () => Promise.resolve(),
  };

  vm.runInNewContext(BOOT_SOURCE.replace('import(', '__import('), context);

  function clickAnchor(href: string) {
    const attrs = new Map([['href', href]]);
    const anchor = Object.assign(new FakeHTMLAnchorElement(), {
      isConnected: true,
      getAttribute: (name: string) => attrs.get(name) ?? null,
      hasAttribute: (name: string) => attrs.has(name),
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
      closest: (selector: string) => (selector === 'a[href]' ? anchor : null),
    });
    let prevented = false;
    for (const fn of listeners.get('click') ?? []) {
      fn({
        button: 0,
        target: anchor,
        preventDefault: () => {
          prevented = true;
        },
        stopImmediatePropagation() {},
      });
    }
    return { anchor, prevented };
  }

  return { assigned, clickAnchor, sandboxWindow };
}

function createTestRouter(initialEntry = '/roadmap') {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
  });
  const dayPlanRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/day-plan',
  });
  const edufestRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workshops/edufest-2026',
  });
  const routeTree = rootRoute.addChildren([
    indexRoute,
    dayPlanRoute,
    edufestRoute,
  ]);
  return createRouter({
    routeTree,
    basepath: '/roadmap',
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

describe('roadmap boot script real TanStack Router handoff', () => {
  it('navigates a real TanStack Router to the pre-hydration clicked link with zero document reloads even if hydration replaces the anchor', async () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox();
    const { anchor, prevented } = clickAnchor('/roadmap/day-plan');
    expect(prevented).toBe(true);

    // Hydration replaces the clicked anchor before the router resolves.
    anchor.isConnected = false;

    const router = createTestRouter('/roadmap');
    let pendingNav: Promise<void> | undefined;
    attachBootHandoff(
      {
        get basepath() {
          return router.basepath;
        },
        getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
        navigate: ({ href }) => {
          pendingNav = router.navigate({
            href,
          } as unknown as Parameters<typeof router.navigate>[0]);
          return pendingNav;
        },
        subscribe: (event, fn) => router.subscribe(event, fn),
      },
      sandboxWindow
    );

    await router.load();
    await pendingNav;

    expect(router.state.location.pathname).toBe('/day-plan');
    expect(router.state.location.publicHref).toBe('/roadmap/day-plan');
    expect(assigned).toEqual([]);
  });

  it('routes a pre-hydration plain /roadmap anchor from the workshop page via the router without reloading', async () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox(
      'https://tuturuuu.com/roadmap/workshops/edufest-2026'
    );
    const { prevented } = clickAnchor('/roadmap');
    expect(prevented).toBe(true);

    const router = createTestRouter('/roadmap/workshops/edufest-2026');
    let pendingNav: Promise<void> | undefined;
    attachBootHandoff(
      {
        get basepath() {
          return router.basepath;
        },
        getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
        navigate: ({ href }) => {
          pendingNav = router.navigate({
            href,
          } as unknown as Parameters<typeof router.navigate>[0]);
          return pendingNav;
        },
        subscribe: (event, fn) => router.subscribe(event, fn),
      },
      sandboxWindow
    );

    await router.load();
    await pendingNav;

    expect(router.state.location.pathname).toBe('/');
    expect(assigned).toEqual([]);
  });

  it('falls back to native navigation when a captured /roadmap path does not match any router route', async () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox();
    const { prevented } = clickAnchor('/roadmap/server-only-endpoint');
    expect(prevented).toBe(true);

    const router = createTestRouter('/roadmap');
    attachBootHandoff(
      {
        get basepath() {
          return router.basepath;
        },
        getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
        navigate: ({ href }) =>
          router.navigate({
            href,
          } as unknown as Parameters<typeof router.navigate>[0]),
        subscribe: (event, fn) => router.subscribe(event, fn),
      },
      sandboxWindow
    );

    await router.load();

    expect(router.state.location.pathname).toBe('/');
    expect(assigned).toEqual(['/roadmap/server-only-endpoint']);
  });

  it('leaves file-extension /roadmap assets native instead of intercepting them', () => {
    const { clickAnchor } = createSandbox();
    const { prevented } = clickAnchor('/roadmap/sitemap.xml');
    expect(prevented).toBe(false);
  });

  it.each([
    '/roadmap/day-plan/unknown',
    '/roadmap/workshops/edufest-2026/unknown',
  ])(
    'falls back to native navigation on fuzzy ancestor match %s',
    async (href) => {
      const { assigned, clickAnchor, sandboxWindow } = createSandbox();
      expect(clickAnchor(href).prevented).toBe(true);

      const router = createTestRouter('/roadmap');
      const navigated: string[] = [];
      attachBootHandoff(
        {
          get basepath() {
            return router.basepath;
          },
          getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
          navigate: async ({ href: targetHref }) => {
            navigated.push(targetHref);
          },
          subscribe: (event, fn) => router.subscribe(event, fn),
        },
        sandboxWindow
      );

      await router.load();

      expect(navigated).toEqual([]);
      expect(assigned).toEqual([href]);
    }
  );

  it('preserves query and hash on valid route handoff and falls back once on rejection', async () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox();
    const href = '/roadmap/day-plan?tab=live#top';
    expect(clickAnchor(href).prevented).toBe(true);

    const router = createTestRouter('/roadmap');
    let pendingNav: Promise<void> | undefined;
    attachBootHandoff(
      {
        get basepath() {
          return router.basepath;
        },
        getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
        navigate: ({ href: targetHref }) => {
          pendingNav = router.navigate({
            href: targetHref,
          } as unknown as Parameters<typeof router.navigate>[0]);
          return pendingNav;
        },
        subscribe: (event, fn) => router.subscribe(event, fn),
      },
      sandboxWindow
    );

    await router.load();
    await pendingNav;

    expect(router.state.location.pathname).toBe('/day-plan');
    expect(router.state.location.hash).toBe('top');
    expect(assigned).toEqual([]);

    const rejected = createSandbox();
    expect(rejected.clickAnchor(href).prevented).toBe(true);
    const callbacks: Array<() => void> = [];
    let attempts = 0;
    attachBootHandoff(
      {
        basepath: '/roadmap',
        getMatchedRoutes: () => [[], {}, {}],
        navigate: async () => {
          attempts += 1;
          throw new Error('navigation failed');
        },
        subscribe: (_event, fn) => callbacks.push(fn),
      },
      rejected.sandboxWindow
    );
    for (const fn of callbacks) fn();
    await Promise.resolve();
    expect(attempts).toBe(1);
    expect(rejected.assigned).toEqual([href]);
  });

  it('leaves external and protocol-confusion hrefs native', () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox();
    for (const href of [
      '//evil.example/roadmap',
      'https://evil.example/roadmap',
      'javascript:alert(1)',
      '/\\evil.example/roadmap',
      '\\\\evil.example/roadmap',
      'https://tuturuuu.com@evil.example/roadmap',
    ]) {
      expect(clickAnchor(href).prevented, href).toBe(false);
    }
    sandboxWindow.__roadmapBoot?.ready?.(() => {
      throw new Error('unexpected handoff');
    });
    expect(assigned).toEqual([]);
  });

  it('falls back to document navigation when mounted under a root basepath', async () => {
    const { assigned, clickAnchor, sandboxWindow } = createSandbox(
      'https://tuturuuu.com/workshops/edufest-2026'
    );
    expect(clickAnchor('/roadmap').prevented).toBe(true);

    const router = createTestRouter('/workshops/edufest-2026');
    router.update({ basepath: '/' });
    attachBootHandoff(
      {
        get basepath() {
          return router.basepath;
        },
        getMatchedRoutes: (pathname) => router.getMatchedRoutes(pathname),
        navigate: () => {
          throw new Error('unexpected route navigation');
        },
        subscribe: (event, fn) => router.subscribe(event, fn),
      },
      sandboxWindow
    );

    await router.load();
    expect(assigned).toEqual(['/roadmap']);
  });
});
