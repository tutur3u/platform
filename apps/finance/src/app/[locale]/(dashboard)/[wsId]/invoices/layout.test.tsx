import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceWorkspace: vi.fn(),
  getFinanceWorkspacePermissions: vi.fn(),
  from: vi.fn(),
  read: vi.fn(),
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
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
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

vi.mock('@/components/invoices/invoices-unavailable-state', () => ({
  InvoicesUnavailableState: () => <div data-unavailable />,
}));

import InvoicesLayout from './layout';

const filters: Array<[string, string]> = [];
const setting = (value: string | null) =>
  mocks.read.mockResolvedValue({ data: value && { value }, error: null });

async function render(wsId = 'personal') {
  const element = await InvoicesLayout({
    children: <div data-invoices-page />,
    params: Promise.resolve({ wsId }),
  });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  vi.clearAllMocks();
  filters.length = 0;
  const query = {
    select: () => query,
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: mocks.read,
  };
  mocks.from.mockReturnValue(query);
  mocks.getFinanceWorkspace.mockResolvedValue({ id: 'ws-resolved' });
  mocks.getFinanceWorkspacePermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      permission === 'manage_workspace_settings',
  });
});

describe('Finance invoices layout (Invoices module gate)', () => {
  it('shows the not-enabled state by default', async () => {
    setting(null);

    const html = await render();

    expect(html).toContain('data-disabled="ws-resolved"');
    expect(html).toContain('data-can-enable="true"');
    expect(html).not.toContain('data-invoices-page');
    expect(mocks.from).toHaveBeenCalledWith('workspace_configs');
    expect(filters).toEqual([
      ['ws_id', 'ws-resolved'],
      ['id', 'ENABLE_FINANCE_INVOICES'],
    ]);
  });

  it('offers no enable action without manage_workspace_settings', async () => {
    setting('false');
    mocks.getFinanceWorkspacePermissions.mockResolvedValue({
      containsPermission: () => false,
    });

    expect(await render()).toContain('data-can-enable="false"');
  });

  it('renders the invoice pages when the module is on', async () => {
    setting('true');

    const html = await render();

    expect(html).toContain('data-invoices-page');
    expect(html).not.toContain('data-disabled');
  });

  it('offers a retry, not the off state, when the setting cannot be read', async () => {
    mocks.read.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const html = await render();

    expect(html).toContain('data-unavailable');
    expect(html).not.toContain('data-disabled');
    expect(html).not.toContain('data-invoices-page');
    consoleError.mockRestore();
  });

  it('404s an unknown workspace', async () => {
    mocks.getFinanceWorkspace.mockResolvedValue(null);

    await expect(render('missing')).rejects.toThrow('NOT_FOUND');
  });
});
