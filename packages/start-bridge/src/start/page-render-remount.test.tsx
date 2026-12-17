// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { withBridgeRequest } from '../server/request-context';
import { resolveBridgePage } from './page-render';

afterEach(cleanup);

function request(path: string, cookie = '') {
  return new Request(`https://nova.test${path}`, { headers: { cookie } });
}

function RootLayout({ children }: { children?: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

function SharedLayout({ children }: { children?: ReactNode }) {
  const [sidebarClicks, setSidebarClicks] = useState(0);
  return (
    <div>
      <button
        type="button"
        data-testid="layout-btn"
        onClick={() => setSidebarClicks((n) => n + 1)}
      >
        layout:{sidebarClicks}
      </button>
      <main>{children}</main>
    </div>
  );
}

// Simulates CustomDataTable calling a per-page column builder hook in the same
// tree position across sibling catch-all pages.
function SharedTable({
  label,
  useColumns,
}: {
  label: string;
  useColumns: () => string;
}) {
  const columns = useColumns();
  const [filter, setFilter] = useState('initial');
  return (
    <div>
      <span data-testid="table-label">{label}</span>
      <span data-testid="table-columns">{columns}</span>
      <button
        type="button"
        data-testid="page-state-btn"
        onClick={() => setFilter('edited')}
      >
        state:{filter}
      </button>
    </div>
  );
}

function useUsersColumns() {
  const [sort] = useState('name');
  return useMemo(() => `users:${sort}`, [sort]);
}

function useWhitelistColumns() {
  const [sort] = useState('email');
  const tag = useRef('wl');
  return useMemo(() => `whitelist:${sort}:${tag.current}`, [sort]);
}

function CatchAllView({ element }: { element: ReactNode }) {
  return <>{element}</>;
}

const pages = [
  {
    pattern: '/users',
    file: 'src/app/[locale]/users/page.tsx',
    defaults: { locale: 'en' },
  },
  {
    pattern: '/users/whitelist',
    file: 'src/app/[locale]/users/whitelist/page.tsx',
    defaults: { locale: 'en' },
  },
  {
    pattern: '/notes/[id]',
    file: 'src/app/[locale]/notes/[id]/page.tsx',
    defaults: { locale: 'en' },
  },
] as const;

function NoteEditor({ id }: { id: string }) {
  const [draft, setDraft] = useState('clean');
  return (
    <button
      type="button"
      data-testid="note-draft"
      onClick={() => setDraft(`dirty-${id}`)}
    >
      {id}:{draft}
    </button>
  );
}

const modules = {
  'src/app/[locale]/users/page.tsx': {
    page: async () => ({
      default: async () => (
        <div className="page">
          <SharedTable label="users" useColumns={useUsersColumns} />
        </div>
      ),
    }),
    layouts: [
      async () => ({ default: RootLayout }),
      async () => ({ default: SharedLayout }),
    ],
  },
  'src/app/[locale]/users/whitelist/page.tsx': {
    page: async () => ({
      default: async () => (
        <div className="page">
          <SharedTable label="whitelist" useColumns={useWhitelistColumns} />
        </div>
      ),
    }),
    layouts: [
      async () => ({ default: RootLayout }),
      async () => ({ default: SharedLayout }),
    ],
  },
  'src/app/[locale]/notes/[id]/page.tsx': {
    page: async () => ({
      default: async ({ params }: { params: Promise<{ id: string }> }) => {
        const { id } = await params;
        return (
          <div className="page">
            <NoteEditor id={id} />
          </div>
        );
      },
    }),
    layouts: [
      async () => ({ default: RootLayout }),
      async () => ({ default: SharedLayout }),
    ],
  },
};

describe('resolveBridgePage page remounting', () => {
  it('remounts when navigating between catch-all pages with different hook trees while keeping shared layouts mounted', async () => {
    const usersPage = await withBridgeRequest(request('/users'), () =>
      resolveBridgePage({ href: '/users', pages, modules })
    );
    const whitelistPage = await withBridgeRequest(
      request('/users/whitelist'),
      () => resolveBridgePage({ href: '/users/whitelist', pages, modules })
    );

    const view = render(<CatchAllView element={usersPage?.element} />);
    expect(view.getByTestId('table-label').textContent).toBe('users');
    expect(view.getByTestId('table-columns').textContent).toBe('users:name');

    fireEvent.click(view.getByTestId('layout-btn'));
    fireEvent.click(view.getByTestId('page-state-btn'));
    expect(view.getByTestId('layout-btn').textContent).toBe('layout:1');
    expect(view.getByTestId('page-state-btn').textContent).toBe('state:edited');

    view.rerender(<CatchAllView element={whitelistPage?.element} />);
    expect(view.getByTestId('table-label').textContent).toBe('whitelist');
    expect(view.getByTestId('table-columns').textContent).toBe(
      'whitelist:email:wl'
    );
    expect(view.getByTestId('page-state-btn').textContent).toBe(
      'state:initial'
    );
    expect(view.getByTestId('layout-btn').textContent).toBe('layout:1');
  });

  it('remounts dynamic pages when route params change', async () => {
    const note1 = await withBridgeRequest(request('/notes/1'), () =>
      resolveBridgePage({ href: '/notes/1', pages, modules })
    );
    const note2 = await withBridgeRequest(request('/notes/2'), () =>
      resolveBridgePage({ href: '/notes/2', pages, modules })
    );

    const view = render(<CatchAllView element={note1?.element} />);
    fireEvent.click(view.getByTestId('note-draft'));
    expect(view.getByTestId('note-draft').textContent).toBe('1:dirty-1');

    view.rerender(<CatchAllView element={note2?.element} />);
    expect(view.getByTestId('note-draft').textContent).toBe('2:clean');
  });

  it('keeps page state mounted when only query searchParams change on the same path', async () => {
    const first = await withBridgeRequest(request('/users?q=a'), () =>
      resolveBridgePage({ href: '/users?q=a', pages, modules })
    );
    const second = await withBridgeRequest(request('/users?q=b'), () =>
      resolveBridgePage({ href: '/users?q=b', pages, modules })
    );

    const view = render(<CatchAllView element={first?.element} />);
    fireEvent.click(view.getByTestId('page-state-btn'));
    expect(view.getByTestId('page-state-btn').textContent).toBe('state:edited');

    view.rerender(<CatchAllView element={second?.element} />);
    expect(view.getByTestId('page-state-btn').textContent).toBe('state:edited');
  });

  it('remounts layoutless pages with different hook trees', async () => {
    const barePages = [
      { pattern: '/a', file: 'a' },
      { pattern: '/b', file: 'b' },
    ] as const;
    const bareModules = {
      a: {
        page: async () => ({
          default: async () => (
            <SharedTable label="a" useColumns={useUsersColumns} />
          ),
        }),
        layouts: [],
      },
      b: {
        page: async () => ({
          default: async () => (
            <SharedTable label="b" useColumns={useWhitelistColumns} />
          ),
        }),
        layouts: [],
      },
    };
    const pageA = await withBridgeRequest(request('/a'), () =>
      resolveBridgePage({ href: '/a', pages: barePages, modules: bareModules })
    );
    const pageB = await withBridgeRequest(request('/b'), () =>
      resolveBridgePage({ href: '/b', pages: barePages, modules: bareModules })
    );

    const view = render(<CatchAllView element={pageA?.element} />);
    expect(view.getByTestId('table-label').textContent).toBe('a');
    view.rerender(<CatchAllView element={pageB?.element} />);
    expect(view.getByTestId('table-label').textContent).toBe('b');
  });

  it('remounts when the locale param changes', async () => {
    const enUsers = await withBridgeRequest(request('/en/users'), () =>
      resolveBridgePage({ href: '/en/users', pages, modules })
    );
    const viUsers = await withBridgeRequest(request('/vi/users'), () =>
      resolveBridgePage({ href: '/vi/users', pages, modules })
    );

    const localeView = render(<CatchAllView element={enUsers?.element} />);
    fireEvent.click(localeView.getByTestId('page-state-btn'));
    expect(localeView.getByTestId('page-state-btn').textContent).toBe(
      'state:edited'
    );
    localeView.rerender(<CatchAllView element={viUsers?.element} />);
    expect(localeView.getByTestId('page-state-btn').textContent).toBe(
      'state:initial'
    );
  });

  it('remounts when root layout omits <body>', async () => {
    function HtmlOnlyRoot({ children }: { children?: ReactNode }) {
      return <html lang="en">{children}</html>;
    }
    const htmlOnlyPages = [
      { pattern: '/a', file: 'a' },
      { pattern: '/b', file: 'b' },
    ] as const;
    const htmlOnlyModules = {
      a: {
        page: async () => ({
          default: async () => (
            <SharedTable label="a" useColumns={useUsersColumns} />
          ),
        }),
        layouts: [async () => ({ default: HtmlOnlyRoot })],
      },
      b: {
        page: async () => ({
          default: async () => (
            <SharedTable label="b" useColumns={useWhitelistColumns} />
          ),
        }),
        layouts: [async () => ({ default: HtmlOnlyRoot })],
      },
    };
    const pageA = await withBridgeRequest(request('/a'), () =>
      resolveBridgePage({
        href: '/a',
        pages: htmlOnlyPages,
        modules: htmlOnlyModules,
      })
    );
    const pageB = await withBridgeRequest(request('/b'), () =>
      resolveBridgePage({
        href: '/b',
        pages: htmlOnlyPages,
        modules: htmlOnlyModules,
      })
    );
    const htmlView = render(<CatchAllView element={pageA?.element} />);
    expect(htmlView.getByTestId('table-label').textContent).toBe('a');
    htmlView.rerender(<CatchAllView element={pageB?.element} />);
    expect(htmlView.getByTestId('table-label').textContent).toBe('b');
  });
});
