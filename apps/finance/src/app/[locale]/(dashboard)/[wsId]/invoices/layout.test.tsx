import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceWorkspace: vi.fn(),
  getFinanceWorkspacePermissions: vi.fn(),
  getWorkspaceConfig: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/workspace', () => ({
  getFinanceWorkspace: mocks.getFinanceWorkspace,
  getFinanceWorkspacePermissions: mocks.getFinanceWorkspacePermissions,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceConfig: mocks.getWorkspaceConfig,
}));
vi.mock('@/components/invoices/invoices-disabled-state', () => ({
  InvoicesDisabledState: ({
    canEnable,
    wsId,
  }: {
    canEnable: boolean;
    wsId: string;
  }) => <div data-disabled={wsId} data-can-enable={String(canEnable)} />,
}));

import InvoicesLayout from './layout';

async function render(wsId = 'personal') {
  const element = await InvoicesLayout({
    children: <div data-invoices-page />,
    params: Promise.resolve({ wsId }),
  });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getFinanceWorkspace.mockResolvedValue({ id: 'ws-resolved' });
  mocks.getFinanceWorkspacePermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      permission === 'manage_workspace_settings',
  });
});

describe('Finance invoices layout (Invoices module gate)', () => {
  it('shows the not-enabled state by default', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue(null);

    const html = await render();

    expect(html).toContain('data-disabled="ws-resolved"');
    expect(html).toContain('data-can-enable="true"');
    expect(html).not.toContain('data-invoices-page');
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith(
      'ws-resolved',
      'ENABLE_FINANCE_INVOICES'
    );
  });

  it('offers no enable action without manage_workspace_settings', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue('false');
    mocks.getFinanceWorkspacePermissions.mockResolvedValue({
      containsPermission: () => false,
    });

    expect(await render()).toContain('data-can-enable="false"');
  });

  it('renders the invoice pages when the module is on', async () => {
    mocks.getWorkspaceConfig.mockResolvedValue('true');

    const html = await render();

    expect(html).toContain('data-invoices-page');
    expect(html).not.toContain('data-disabled');
  });

  it('404s an unknown workspace', async () => {
    mocks.getFinanceWorkspace.mockResolvedValue(null);

    await expect(render('missing')).rejects.toThrow('NOT_FOUND');
  });
});
