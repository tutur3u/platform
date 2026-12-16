import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import Page from './page';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  table: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from }),
  createClient: async () => ({ from: mocks.from }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifySecret: async () => true,
  getPermissions: async () => ({ withoutPermission: () => false }),
}));
vi.mock('@/lib/workspace', () => ({
  getAppWorkspacePermissions: async () => ({ withoutPermission: () => false }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('@tuturuuu/icons', () => ({ Plus: () => null }));
vi.mock('@tuturuuu/ui/button', () => ({ Button: () => null }));
vi.mock('@tuturuuu/ui/separator', () => ({ Separator: () => null }));
vi.mock('@tuturuuu/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@tuturuuu/ui/custom/tables/custom-data-table', () => ({
  CustomDataTable: (props: unknown) => {
    mocks.table(props);
    return null;
  },
}));
vi.mock('./columns', () => ({ apiKeyColumns: () => [] }));
vi.mock('./edit-dialog', () => ({ default: () => null }));
vi.mock('./sdk-guide', () => ({ default: () => null }));

const wsId = 'ws-1';
const tableRow = {
  id: 'key-1',
  ws_id: wsId,
  name: 'Server key',
  description: 'Used by the server',
  key_prefix: 'example-prefix',
  role_id: 'role-1',
  expires_at: null,
  created_at: '2026-10-01T00:00:00Z',
  last_used_at: null,
};
const storedRow = {
  ...tableRow,
  key_hash: 'stored-hash-marker',
  created_by: 'user-1',
  updated_at: '2026-10-02T00:00:00Z',
  scopes: [],
};
const lastUsedAt = '2026-10-03T00:00:00Z';

function query(data: object[], count: number | null = null) {
  const result = Promise.resolve({ data, count, error: null });
  const chain = () => result;
  return Object.assign(result, {
    eq: chain,
    in: chain,
    order: chain,
    range: chain,
    limit: chain,
  });
}

it('passes only table and action fields to the API key table', async () => {
  mocks.from.mockImplementation((table: string) => ({
    select: (columns: string) => {
      switch (table) {
        case 'workspace_api_keys': {
          const selected = columns.split(',').map((column) => column.trim());
          const row =
            columns === '*'
              ? { ...storedRow }
              : Object.fromEntries(
                  Object.entries(storedRow).filter(([name]) =>
                    selected.includes(name)
                  )
                );
          return query([row], 1);
        }
        case 'workspace_api_key_usage_logs':
          return query([{ api_key_id: tableRow.id, created_at: lastUsedAt }]);
        case 'workspace_roles':
          return query([{ id: tableRow.role_id, name: 'Role' }]);
        default:
          throw new Error(`Unexpected table ${table}`);
      }
    },
  }));

  const wrapper = await Page({
    params: Promise.resolve({ wsId }),
    searchParams: Promise.resolve({}),
  });
  if (
    !isValidElement<{
      children: (context: { wsId: string }) => Promise<ReactNode>;
    }>(wrapper)
  ) {
    throw new Error('Expected the workspace wrapper');
  }
  renderToStaticMarkup(await wrapper.props.children({ wsId }));

  expect(mocks.table).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      count: 1,
      data: [{ ...tableRow, last_used_at: lastUsedAt }],
    })
  );
});
