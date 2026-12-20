import { notFound, redirect } from '@tanstack/router-core';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP_LOCATION_HEADER } from '../core/base-path';
import {
  after,
  bridgeRequest,
  cookies,
  withBridgeRequest,
  type BridgeRequestInit,
} from '../server/request-context';
import { bridgeRedirect, markOutsideAppRedirect } from './absolute-redirect';
import { type PageModule, resolveBridgePage } from './page-render';

type Render = PageModule['default'];
type Wrapper = { children: ReactNode };

function render(
  page: Render,
  layouts: Render[],
  headers = new Headers(),
  extra: Partial<BridgeRequestInit> = {}
) {
  const href = '/alpha/timer';
  return withBridgeRequest(
    {
      request: new Request('https://track.test/track/alpha/timer'),
      appBase: '/track',
      responseHeaders: headers,
      ...extra,
    },
    () =>
      resolveBridgePage({
        href,
        pages: [{ pattern: '/[wsId]/timer', file: 'timer' }],
        modules: {
          timer: {
            page: async () => ({ default: page }),
            layouts: layouts.map((component) => async () => ({
              default: component,
            })),
          },
        },
      })
  );
}

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

describe('concurrent page segments', () => {
  it('starts the page and every layout before any body finishes, composing inside out', async () => {
    const starts: string[] = [];
    const entered = deferred();
    const gate = deferred();
    const pause = (name: string) => {
      starts.push(name);
      entered.release();
      return gate.wait;
    };
    const loading = render(async () => {
      await pause('page');
      return <p>timer</p>;
    }, [
      async ({ children }: Wrapper) => {
        await pause('root');
        return (
          <html lang="en">
            <body className="shell">{children}</body>
          </html>
        );
      },
      async ({ children }: Wrapper) => {
        await pause('outer');
        return <section>{children}</section>;
      },
      async ({ children }: Wrapper) => {
        await pause('inner');
        return <main>{children}</main>;
      },
    ]);
    await entered.wait;
    const beforeRelease = [...starts];
    gate.release();
    const result = await loading;
    expect(beforeRelease).toEqual(['page', 'inner', 'outer', 'root']);
    expect(result?.body).toEqual({ className: 'shell' });
    expect(renderToStaticMarkup(result?.element)).toBe(
      '<section><main><p>timer</p></main></section>'
    );
  });

  it.each(['redirect', 'error', 'missing'] as const)(
    'a later layout redirect wins over a page %s',
    async (kind) => {
      const login = redirect({ href: '/login' });
      const page =
        kind === 'missing'
          ? notFound()
          : kind === 'error'
            ? new Error('page')
            : redirect({ href: '/timer' });
      const result = render(async () => {
        throw page;
      }, [
        async () => {
          await Promise.resolve();
          throw login;
        },
      ]);
      await expect(result).rejects.toBe(login);
    }
  );

  it('keeps the winning absolute redirect marker even if the page finishes last', async () => {
    const headers = new Headers();
    const result = render(
      async () => {
        await Promise.resolve();
        throw bridgeRedirect('https://track.test/page');
      },
      [
        async () => {
          throw redirect({ href: 'https://track.test/login?from=timer' });
        },
      ],
      headers
    );
    await expect(result).rejects.toMatchObject({
      options: { href: 'https://track.test/login?from=timer' },
    });
    expect(headers.get(OUTSIDE_APP_LOCATION_HEADER)).toBe('/login?from=timer');
  });

  it.each(['relative', 'failure'] as const)(
    'clears a losing absolute redirect marker for a %s outcome',
    async (kind) => {
      const headers = new Headers();
      const winning =
        kind === 'relative' ? redirect({ href: '/login' }) : notFound();
      const result = render(
        async () => <p>ok</p>,
        [
          async () => {
            bridgeRedirect('https://track.test/login');
            throw new Error('root');
          },
          async () => {
            throw winning;
          },
        ],
        headers
      );
      await expect(result).rejects.toBe(winning);
      expect(headers.has(OUTSIDE_APP_LOCATION_HEADER)).toBe(false);
    }
  );

  it.each([notFound(), new Error('page'), redirect({ href: '/page' })])(
    'keeps page failure precedence independent of completion order',
    async (failure) => {
      const result = render(async () => {
        await Promise.resolve();
        throw failure;
      }, [
        () => {
          throw new Error('synchronous root');
        },
        async () => {
          throw new Error('inner');
        },
      ]);
      await expect(result).rejects.toBe(failure);
    }
  );

  it.each([notFound(), new Error('inner')])(
    'keeps the innermost layout failure even when the root finishes first',
    async (failure) => {
      const result = render(
        async () => <p>ok</p>,
        [
          async () => {
            throw new Error('root');
          },
          async () => {
            await Promise.resolve();
            throw failure;
          },
        ]
      );
      await expect(result).rejects.toBe(failure);
    }
  );
  it('renders a layoutless page exactly once', async () => {
    const calls: string[] = [];
    const result = await render(async () => {
      calls.push('page');
      return <p>alone</p>;
    }, []);
    expect(renderToStaticMarkup(result?.element)).toBe('<p>alone</p>');
    expect(calls).toEqual(['page']);
  });

  it.each([notFound(), new Error('feature'), redirect({ href: '/feature' })])(
    'gives the outer workspace redirect priority across three layouts',
    async (failure) => {
      const login = redirect({ href: '/login' });
      const result = render(async () => {
        throw new Error('page');
      }, [
        ({ children }: Wrapper) => (
          <html lang="en">
            <body>{children}</body>
          </html>
        ),
        async () => {
          await Promise.resolve();
          throw login;
        },
        async () => {
          throw failure;
        },
      ]);
      await expect(result).rejects.toBe(login);
    }
  );

  it('settles every sibling before rejecting and reports no unhandled failures', async () => {
    const unhandled: unknown[] = [];
    const record = (error: unknown) => {
      unhandled.push(error);
    };
    process.on('unhandledRejection', record);
    const login = redirect({ href: '/login' });
    const finished: string[] = [];
    const start = performance.now();
    try {
      const result = render(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        finished.push('page');
        throw new Error('slow page');
      }, [
        () => {
          throw login;
        },
        async () => {
          throw notFound();
        },
        async () => {
          await Promise.resolve();
          throw new Error('inner');
        },
      ]);
      const failure = await result.catch((error: unknown) => error);
      const elapsed = performance.now() - start;
      const beforeReject = finished.slice();
      await new Promise((resolve) => setTimeout(resolve, 0));
      console.info(
        'Redirect elapsed ms',
        elapsed,
        'unhandled',
        unhandled.length
      );
      expect(beforeReject).toEqual(['page']);
      expect(failure).toBe(login);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  it.each(['cross-origin', 'not found'])(
    'discards losing writes and navigation effects for %s',
    async (kind) => {
      const response = new Headers({ [OUTSIDE_APP_LOCATION_HEADER]: '/old' });
      const source = new Headers({ cookie: 'keep=yes' });
      const losingWrite = deferred();
      let parentCookie: string | null = null;
      let siblingKeep: string | undefined;
      let siblingTrial: string | undefined;
      const observed: string[] = [];
      const tasks: Promise<unknown>[] = [];
      const callbacks: string[] = [];
      const winner =
        kind === 'cross-origin'
          ? redirect({ href: 'https://other.test/login' })
          : notFound();
      const result = render(
        async () => {
          const jar = await cookies();
          jar.set('trial', 'losing');
          jar.delete('keep');
          losingWrite.release();
          const ctx = bridgeRequest();
          ctx.responseHeaders.set('cache-control', 'public');
          ctx.waitUntil?.(Promise.resolve());
          after(() => {
            callbacks.push('lost');
          });
          const losing = bridgeRedirect('https://track.test/losing');
          ctx.observeNavigation?.('/losing', losing);
          return <p>private</p>;
        },
        [
          async () => {
            // Read before the winning write can mask a shared cookie source.
            await losingWrite.wait;
            parentCookie = source.get('cookie');
            const jar = await cookies();
            siblingKeep = jar.get('keep')?.value;
            siblingTrial = jar.get('trial')?.value;
            jar.set('chosen', 'yes');
            bridgeRequest().observeNavigation?.('/chosen', winner);
            after(() => {
              callbacks.push('chosen');
            });
            throw winner;
          },
        ],
        response,
        {
          cookieSource: source,
          waitUntil: (work) => tasks.push(work),
          observeNavigation: (href) => observed.push(href),
        }
      );
      await expect(result).rejects.toBe(winner);
      await Promise.all(tasks);
      expect(parentCookie).toBe('keep=yes');
      expect(siblingKeep).toBe('yes');
      expect(siblingTrial).toBeUndefined();
      expect(response.getSetCookie()).toHaveLength(1);
      expect(response.getSetCookie()[0]).toContain('chosen=yes');
      expect(response.has(OUTSIDE_APP_LOCATION_HEADER)).toBe(false);
      expect(response.has('cache-control')).toBe(false);
      expect(source.get('cookie')).toContain('keep=yes');
      expect(source.get('cookie')).not.toContain('losing');
      expect(source.get('cookie')).toContain('chosen=yes');
      expect(observed).toEqual(['/chosen']);
      expect(tasks).toHaveLength(1);
      expect(callbacks).toEqual(['chosen']);
    }
  );

  it('commits successful segments in render order and clears caught redirect markers', async () => {
    const response = new Headers();
    const source = new Headers();
    const tasks: Promise<unknown>[] = [];
    const callbacks: string[] = [];
    const result = await render(
      async () => {
        await Promise.resolve();
        (await cookies()).set('page', 'yes');
        bridgeRequest().responseHeaders.set('x-order', 'page');
        after(() => {
          callbacks.push('page');
        });
        return <p>ok</p>;
      },
      [
        async ({ children }: Wrapper) => {
          (await cookies()).set('layout', 'yes');
          bridgeRequest().responseHeaders.set('x-order', 'layout');
          after(() => {
            callbacks.push('layout');
          });
          try {
            throw bridgeRedirect('https://track.test/caught');
          } catch {
            return (
              <html lang="en">
                <body>{children}</body>
              </html>
            );
          }
        },
      ],
      response,
      { cookieSource: source, waitUntil: (work) => tasks.push(work) }
    );
    await Promise.all(tasks);
    expect(response.get('x-order')).toBe('layout');
    expect(response.has(OUTSIDE_APP_LOCATION_HEADER)).toBe(false);
    expect(response.getSetCookie()).toHaveLength(2);
    expect(source.get('cookie')).toContain('page=yes');
    expect(source.get('cookie')).toContain('layout=yes');
    expect(callbacks).toEqual(['page', 'layout']);
    expect(renderToStaticMarkup(result?.element)).toBe('<p>ok</p>');
  });

  it('drops a same-origin marker for a cross-origin winner or malformed target', async () => {
    const headers = new Headers();
    await withBridgeRequest(
      { request: new Request('https://track.test/'), responseHeaders: headers },
      () => {
        bridgeRedirect('https://track.test/losing');
        expect(headers.has(OUTSIDE_APP_LOCATION_HEADER)).toBe(true);
        bridgeRedirect('https://other.test/login');
        expect(headers.has(OUTSIDE_APP_LOCATION_HEADER)).toBe(false);
        expect(() => markOutsideAppRedirect('https://[')).not.toThrow();
      }
    );
  });
});
