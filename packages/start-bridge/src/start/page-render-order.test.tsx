import { notFound, redirect } from '@tanstack/router-core';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP_LOCATION_HEADER } from '../core/base-path';
import { withBridgeRequest } from '../server/request-context';
import { bridgeRedirect } from './absolute-redirect';
import { type PageModule, resolveBridgePage } from './page-render';

type Render = PageModule['default'];
type Wrapper = { children: ReactNode };

function render(page: Render, layouts: Render[], headers = new Headers()) {
  const href = '/alpha/timer';
  return withBridgeRequest(
    {
      request: new Request('https://track.test/track/alpha/timer'),
      appBase: '/track',
      responseHeaders: headers,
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
          throw bridgeRedirect('https://track.test/login?from=timer');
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
            throw bridgeRedirect('https://track.test/login');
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

  it.each([notFound(), new Error('inner'), redirect({ href: '/inner' })])(
    'keeps the innermost layout failure even when the root finishes first',
    async (failure) => {
      const result = render(
        async () => <p>ok</p>,
        [
          async () => {
            throw redirect({ href: '/root' });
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
});
