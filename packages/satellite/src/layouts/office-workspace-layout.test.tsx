// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OfficeWorkspaceLayout } from './office-workspace-layout';

vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaces: async () => {
    throw new Error('Workspace list unavailable');
  },
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('../auth', () => ({ getSatelliteCurrentUser: async () => null }));
vi.mock('../components/create-navbar-actions', () => ({
  createNavbarActions: vi.fn(),
}));
vi.mock('../components/notification-popover', () => ({ default: vi.fn() }));
vi.mock('../components/office-structure', () => ({ OfficeStructure: vi.fn() }));
vi.mock('../components/user-nav-client', () => ({ default: vi.fn() }));
vi.mock('../context/sidebar-context', () => ({ SidebarProvider: vi.fn() }));

it('keeps an independently authorized item readable when the workspace list fails', async () => {
  render(
    await OfficeWorkspaceLayout({
      app: 'sheets',
      children: 'Shared workbook',
      options: {},
      userId: 'member',
      webAppUrl: 'https://tuturuuu.com',
      ws: 'personal',
    })
  );
  expect(screen.getByRole('main').textContent).toBe('Shared workbook');
});
