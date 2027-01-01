// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WikiWorkspaceLayout from './layout';

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  listSpaces: vi.fn(),
  listWorkspaces: vi.fn(),
  session: vi.fn(),
  currentUser: vi.fn(),
}));

vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: async () => {},
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
  }),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => mocks.session(),
  getSatelliteCurrentUser: () => mocks.currentUser(),
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: () => ({ baseUrl: 'https://tuturuuu.com' }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaces: () => mocks.listWorkspaces(),
}));
vi.mock('@tuturuuu/internal-api/wiki', () => ({
  workspaceWiki: () => ({
    getWorkspaceContext: mocks.getContext,
    listSpaces: mocks.listSpaces,
  }),
}));
vi.mock('@tuturuuu/satellite/sidebar-context', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@tuturuuu/satellite/create-navbar-actions', () => ({
  createNavbarActions: () => () => null,
}));
vi.mock('@tuturuuu/satellite/notification-popover', () => ({
  default: () => null,
}));
vi.mock('@tuturuuu/satellite/user-nav-client', () => ({
  default: () => null,
}));
vi.mock('./_components/wiki-workspace-shell', () => ({
  WikiWorkspaceShell: ({
    wsId,
    initialSpaces,
    children,
  }: {
    wsId: string;
    initialSpaces: unknown[];
    children: ReactNode;
  }) => (
    <div
      data-spaces={initialSpaces.length}
      data-testid="wiki-workspace-shell"
      data-ws={wsId}
    >
      {children}
    </div>
  ),
}));

afterEach(() => cleanup());

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ id: 'user-1' });
  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'u@example.com' });
  mocks.getContext.mockResolvedValue({
    ws_id: '00000000-0000-4000-8000-000000000001',
    can_create: true,
  });
  mocks.listWorkspaces.mockResolvedValue([
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Synth',
      personal: false,
      tier: 'PRO',
    },
  ]);
  mocks.listSpaces.mockResolvedValue({
    spaces: [{ slug: 'handbook', title: 'Handbook' }],
  });
});

describe('WikiWorkspaceLayout', () => {
  it('renders persistent WikiWorkspaceShell with initial spaces when enabled', async () => {
    render(
      await WikiWorkspaceLayout({
        params: Promise.resolve({ wsId: 'acme' }),
        children: <div>page-body</div>,
      })
    );
    const shell = screen.getByTestId('wiki-workspace-shell');
    expect(shell.dataset.ws).toBe('00000000-0000-4000-8000-000000000001');
    expect(shell.dataset.spaces).toBe('1');
    expect(screen.getByText('page-body')).toBeTruthy();
  });

  it('passes through personal not_enabled state without shell', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Wiki is disabled', 403)
    );
    render(
      await WikiWorkspaceLayout({
        params: Promise.resolve({ wsId: 'personal' }),
        children: <div>not-enabled-body</div>,
      })
    );
    expect(screen.queryByTestId('wiki-workspace-shell')).toBeNull();
    expect(screen.getByText('not-enabled-body')).toBeTruthy();
  });

  it('404s non-personal disabled workspace', async () => {
    mocks.getContext.mockRejectedValue(
      new InternalApiError('Wiki is disabled', 403)
    );
    await expect(
      WikiWorkspaceLayout({
        params: Promise.resolve({ wsId: 'acme' }),
        children: <div />,
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('keeps the rendered WikiWorkspaceShell DOM node mounted across page param changes', async () => {
    const route = (page: string) =>
      WikiWorkspaceLayout({
        params: Promise.resolve({
          wsId: 'acme',
          space: 'handbook',
          path: [page],
        } as { wsId: string }),
        children: <div>{page}</div>,
      });

    const { rerender } = render(await route('alpha'));
    const original = screen.getByTestId('wiki-workspace-shell');
    rerender(await route('beta'));
    expect(screen.getByTestId('wiki-workspace-shell')).toBe(original);
    expect(screen.getByText('beta')).toBeTruthy();
  });
});
