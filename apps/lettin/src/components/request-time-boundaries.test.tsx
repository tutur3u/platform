import { Suspense } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import Layout from '../app/[locale]/[wsId]/layout';
import WorldPage from '../app/[locale]/[wsId]/worlds/[worldId]/page';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  user: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(path);
  }),
}));
vi.mock('next/server', () => ({ connection: mocks.connection }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));
vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaces: vi.fn(),
  withForwardedInternalApiAuth: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({ getWorkspace: vi.fn() }));
vi.mock('@tuturuuu/satellite/notification-popover', () => ({
  default: () => null,
}));
vi.mock('@tuturuuu/satellite/sidebar-context', () => ({
  SidebarProvider: () => null,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: vi.fn(),
  getSidebarCollapsedState: vi.fn(),
  parseSidebarBehavior: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: () => null,
}));
vi.mock('./app-user-nav', () => ({ AppUserNav: () => null }));
vi.mock('./brand', () => ({ Brand: () => null }));
vi.mock('./workspace-invitation', () => ({ WorkspaceInvitation: () => null }));
vi.mock('../app/[locale]/[wsId]/navigation', () => ({
  getNavigationLinks: vi.fn(),
}));
vi.mock('../app/[locale]/[wsId]/structure', () => ({ Structure: () => null }));
vi.mock('./world-studio', () => ({ WorldStudio: () => null }));

afterEach(() => vi.clearAllMocks());

test('workspace suspends before request-time work', async () => {
  let release!: () => void;
  mocks.connection.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const wrapper = Layout({
    children: null,
    params: Promise.resolve({ wsId: 'synthetic' }),
  });
  expect(wrapper.type).toBe(Suspense);
  expect(mocks.connection).not.toHaveBeenCalled();
  const child = wrapper.props.children;
  const pending = child.type(child.props);
  expect(mocks.connection).toHaveBeenCalledOnce();
  expect(mocks.user).not.toHaveBeenCalled();
  release();
  await expect(pending).rejects.toThrow('/login');
  expect(mocks.user).toHaveBeenCalledWith('lettin');
});

test('world awaits connection before request-time work and wraps WorldStudio in Suspense', async () => {
  let release!: () => void;
  mocks.connection.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const pending = WorldPage({
    params: Promise.resolve({
      wsId: 'synthetic',
      worldId: '00000000-0000-4000-8000-000000000000',
    }),
    searchParams: Promise.resolve({ entry: 'synthetic-entry' }),
  });
  expect(mocks.connection).toHaveBeenCalledOnce();
  expect(mocks.user).not.toHaveBeenCalled();
  release();
  const wrapper = await pending;
  expect(wrapper.type).toBe(Suspense);
  expect(wrapper.props.children.props.initialEntry).toBe('synthetic-entry');
});
