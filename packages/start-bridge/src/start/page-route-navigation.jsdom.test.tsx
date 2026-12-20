// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgePageRoute } from './page-route';
import { pendingLazyChunks, settleServerContent } from './settle-content';

afterEach(cleanup);

interface FlightChunk {
  status: string;
  value: ReactNode;
  then: (onFulfilled: () => void) => void;
}

/** A Flight lazy element: `_init` throws its chunk until the row arrives. */
function flightLazy(value: () => ReactNode) {
  const listeners: Array<() => void> = [];
  const chunk: FlightChunk = {
    status: 'pending',
    value: undefined,
    then: (onFulfilled) => {
      if (chunk.status === 'fulfilled') onFulfilled();
      else listeners.push(onFulfilled);
    },
  };
  const resolve = () => {
    chunk.status = 'fulfilled';
    chunk.value = value();
    for (const listener of listeners.splice(0)) listener();
  };
  const element = {
    $$typeof: Symbol.for('react.lazy'),
    _payload: chunk,
    _init: (payload: FlightChunk) => {
      if (payload.status === 'fulfilled') return payload.value;
      throw payload;
    },
  } as unknown as ReactNode;
  return { element, resolve, chunk };
}

// One component type for every tree, like Start's RscNodeRenderer.
function Tree({ tree }: { tree: ReactNode }) {
  return tree;
}

/** The decoded renderable Start returns for `renderServerComponent`. */
function renderable(tree: ReactNode, cssHrefs?: Set<string>) {
  const element = createElement(Tree, { tree });
  return new Proxy(element, {
    get: (target, key) => {
      if (key === Symbol.for('tanstack.rsc.getTree')) return () => tree;
      // The eager decode collects stylesheet hrefs after it finishes.
      if (key === Symbol.for('tanstack.rsc.cssHrefs')) return cssHrefs;
      return Reflect.get(target, key);
    },
  });
}

/** A received Flight row that parses (to `next`) only when first awaited. */
function unparsedRow(next: () => ReactNode) {
  const chunk = {
    status: 'resolved_model' as string,
    value: '["$","main",null,{"children":"$L2"}]' as unknown,
    then(onFulfilled: () => void) {
      chunk.status = 'fulfilled';
      chunk.value = next();
      onFulfilled();
    },
  };
  return {
    chunk,
    element: {
      $$typeof: Symbol.for('react.lazy'),
      _payload: chunk,
      _init: () => chunk.value,
    } as unknown as ReactNode,
  };
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div>
      <aside data-testid="sidebar">Sidebar</aside>
      <main>{children}</main>
    </div>
  );
}

// Satellite layouts wrap the whole shell in their own Suspense boundary.
function pageTree(body: ReactNode) {
  return (
    <Suspense fallback={<p>Layout skeleton</p>}>
      <Shell>{body}</Shell>
    </Suspense>
  );
}

describe('settleServerContent', () => {
  it('finds pending chunks inside Suspense boundaries', () => {
    const lazy = flightLazy(() => <p>Body</p>);
    expect(pendingLazyChunks(pageTree(lazy.element))).toEqual([lazy.chunk]);
    lazy.resolve();
    expect(pendingLazyChunks(pageTree(lazy.element))).toEqual([]);
  });

  it('waits for pending chunks and gives up at the deadline', async () => {
    const lazy = flightLazy(() => <p>Body</p>);
    let settled = false;
    const settling = settleServerContent(
      renderable(pageTree(lazy.element))
    ).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    lazy.resolve();
    await settling;
    expect(settled).toBe(true);

    const stuck = flightLazy(() => null);
    await settleServerContent(renderable(stuck.element), { timeoutMs: 10 });
    expect(stuck.chunk.status).toBe('pending');
  });

  it('settles content whose eager decode collected stylesheet hrefs', async () => {
    const lazy = flightLazy(() => <p>Body</p>);
    let settled = false;
    const settling = settleServerContent(
      renderable(pageTree(lazy.element), new Set(['/assets/globals.css']))
    ).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    lazy.resolve();
    await settling;
    expect(settled).toBe(true);
  });

  it('parses received rows and waits for the chunks inside them', async () => {
    const inner = flightLazy(() => <p>Body</p>);
    const row = unparsedRow(() => <main>{inner.element}</main>);
    let settled = false;
    const settling = settleServerContent(
      renderable(pageTree(row.element))
    ).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(row.chunk.status).toBe('fulfilled');
    expect(settled).toBe(false);
    inner.resolve();
    await settling;
    expect(settled).toBe(true);
  });

  it('walks huge props and throwing getters without failing the navigation', async () => {
    const lazy = flightLazy(() => null);
    const rows = Array.from({ length: 200_000 }, (_, id) => ({ id }));
    const hostile = Object.defineProperty({}, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter');
      },
    });
    const tree = { props: { rows, hostile, children: lazy.element } };
    expect(() => pendingLazyChunks(tree)).not.toThrow();
    await settleServerContent(renderable(tree as unknown as ReactNode), {
      timeoutMs: 10,
    });
  });

  it('stops when the navigation is aborted', async () => {
    const lazy = flightLazy(() => null);
    const controller = new AbortController();
    const settling = settleServerContent(renderable(lazy.element), {
      signal: controller.signal,
      timeoutMs: 60_000,
    });
    controller.abort();
    await settling;
    expect(lazy.chunk.status).toBe('pending');
  });

  it('stops on a chunk that stays unsettled after it was awaited', async () => {
    const chunk = {
      status: 'blocked',
      then: (onFulfilled: () => void) => onFulfilled(),
    };
    const element = {
      $$typeof: Symbol.for('react.lazy'),
      _payload: chunk,
      _init: () => null,
    } as unknown as ReactNode;
    await settleServerContent(renderable(element), { timeoutMs: 60_000 });
  });

  it('leaves content alone when its decode starts during render', async () => {
    let read = false;
    const deferred = new Proxy(createElement('div'), {
      get: (target, key) => {
        if (key === Symbol.for('tanstack.rsc.jsPreloads'))
          return new Set(['/assets/page.js']);
        if (key === Symbol.for('tanstack.rsc.getTree'))
          return () => {
            read = true;
            return null;
          };
        return Reflect.get(target, key);
      },
    });
    await settleServerContent(deferred);
    await settleServerContent(<p>plain</p>);
    expect(read).toBe(false);
  });
});

describe('bridge page navigation', () => {
  it('keeps the mounted layout until the next tree can render', async () => {
    const next = flightLazy(() => <p>Second page</p>);
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({
      getParentRoute: () => root,
      path: '$',
      ...createBridgePageRoute({
        load: async (href) => ({
          pattern: '/[page]',
          head: { meta: [], links: [] },
          html: {},
          body: {},
          content: renderable(
            pageTree(href.startsWith('/b') ? next.element : <p>First page</p>)
          ),
        }),
      }),
    });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ['/a'] }),
    });

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('First page')).toBeTruthy();
    const sidebar = screen.getByTestId('sidebar');

    let navigation!: Promise<void>;
    await act(async () => {
      navigation = router.navigate({ to: '/$', params: { _splat: 'b' } });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText('Layout skeleton')).toBeNull();
    expect(screen.getByText('First page')).toBeTruthy();
    expect(screen.getByTestId('sidebar')).toBe(sidebar);

    await act(async () => {
      next.resolve();
      await navigation;
    });
    expect(await screen.findByText('Second page')).toBeTruthy();
    expect(screen.queryByText('Layout skeleton')).toBeNull();
    expect(screen.queryByText('First page')).toBeNull();
    expect(screen.getByTestId('sidebar')).toBe(sidebar);
  });
});

describe('a client navigation that the function proxy refuses', () => {
  const firstPage = {
    pattern: '/[page]',
    head: { meta: [], links: [] },
    html: {},
    body: {},
    content: renderable(<p>First page</p>),
  };

  /** Opens `/a`, then moves to `/b?tab=1`, which answers with `refusal`. */
  async function open(refusal: unknown) {
    const documentLoad = vi.fn();
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({
      getParentRoute: () => root,
      path: '$',
      ...createBridgePageRoute({
        load: async (href) =>
          (href.startsWith('/b') ? refusal : firstPage) as typeof firstPage,
      }),
    });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ['/a'] }),
    });
    const navigate = router.navigate;
    router.navigate = (async (options) => {
      if (!options.reloadDocument) return navigate(options);
      documentLoad(options.href);
    }) as typeof navigate;
    const destination = {
      to: '/$',
      params: { _splat: 'b' },
      search: { tab: 1 },
    } as never;

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('First page')).toBeTruthy();
    return { destination, documentLoad, router };
  }

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['', '/b?tab=1'],
    ['/store', '/store/b?tab=1'],
  ])(
    'loads the address as a document when the session ended (base %j)',
    async (base, address) => {
      vi.stubEnv('VITE_TUTURUUU_BASE_PATH', base);
      const { destination, documentLoad, router } = await open({
        error: 'Unauthorized',
      });
      await act(async () => {
        void router.navigate(destination);
        await vi.waitFor(() => expect(documentLoad).toHaveBeenCalled());
      });
      expect(documentLoad).toHaveBeenCalledOnce();
      expect(documentLoad).toHaveBeenCalledWith(address);
      expect(screen.queryByText(/refused/u)).toBeNull();
    }
  );

  it.each([
    ['/.//other.example/x', '//other.example/x'],
    ['//other.example/x', undefined],
    ['/\\\\other.example/x', undefined],
    ['https://other.example/x', undefined],
  ])('never loads another site for %j', async (href, path) => {
    const { loader } = createBridgePageRoute({
      load: async () => ({ error: 'Unauthorized' }) as never,
    });
    const error = await loader
      .handler({ location: { href } } as never)
      .catch((thrown: unknown) => thrown);
    const target = (error as { options?: { href?: string } }).options?.href;
    if (target) expect(new URL(target).origin).toBe(window.location.origin);
    else expect(error).toEqual(new Error('The page request was refused'));
    if (path) expect(target).toBe(`${window.location.origin}${path}`);
  });

  it('does not leave the page when only a preload is refused', async () => {
    const { destination, documentLoad, router } = await open({
      error: 'Unauthorized',
    });
    await act(async () => {
      await router.preloadRoute(destination).catch(() => undefined);
    });
    expect(documentLoad).not.toHaveBeenCalled();
    expect(screen.getByText('First page')).toBeTruthy();
  });

  it.each([
    { code: 'MFA_REQUIRED', error: 'MFA verification required' },
    { code: 'AUTH_UNAVAILABLE', error: 'Unable to verify account security' },
    { error: 'Too Many Requests' },
  ])(
    'shows the error page and stays in the app for $error',
    async (refusal) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { destination, documentLoad, router } = await open(refusal);
      await act(async () => {
        await router.navigate(destination);
      });
      expect(documentLoad).not.toHaveBeenCalled();
      expect(screen.queryByText('First page')).toBeNull();
      expect(document.body.textContent).toMatch(/500|wrong/iu);
      log.mockRestore();
    }
  );
});
