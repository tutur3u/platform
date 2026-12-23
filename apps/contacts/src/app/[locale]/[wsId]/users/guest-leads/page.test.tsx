import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  permissions: vi.fn(),
  table: vi.fn(() => null),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/ui/custom/tables/custom-data-table', () => ({
  CustomDataTable: mocks.table,
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: mocks.permissions,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./header', () => ({ GuestLeadHeader: () => null }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));

import type { GuestUserLead } from '@tuturuuu/types/primitives/GuestUserLead';
import { getGuestLeadColumns } from './columns';
import Page from './page';

const EMAIL = 'lead@example.invalid';
const lead: GuestUserLead = {
  id: 'lead-1',
  full_name: 'Minh An',
  email: EMAIL,
  phone: '0900000123',
  gender: 'FEMALE',
  attendance_count: 3,
  group_id: 'group-1',
  group_name: 'Trial',
  has_lead_generation: false,
  created_at: '2026-12-01T00:00:00Z',
};
let leads: GuestUserLead[];

interface TableProps {
  data: GuestUserLead[];
  extraData: { canViewPrivateInfo: boolean };
}

function findTable(node: ReactNode): ReactElement<TableProps> | null {
  if (Array.isArray(node)) return node.map(findTable).find(Boolean) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (node.type === mocks.table)
    return node as unknown as ReactElement<TableProps>;
  return findTable(node.props.children);
}

async function load(...allowed: string[]) {
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      ['create_lead_generations', ...allowed].includes(permission),
  });
  const wrapper = (await Page({
    params: Promise.resolve({ wsId: 'ws-1' }),
    searchParams: Promise.resolve({ page: '1', pageSize: '10', q: '' }),
  })) as ReactElement<{
    children: (props: { wsId: string }) => Promise<ReactNode>;
  }>;
  const table = findTable(await wrapper.props.children({ wsId: 'ws-1' }));
  if (!table) throw new Error('The page has no table');

  const { data, extraData } = table.props;
  const columns = getGuestLeadColumns({
    extraData,
    namespace: 'guest-lead-data-table',
    t: (key: string) => key,
  }).map((column) =>
    'accessorKey' in column ? String(column.accessorKey) : column.id
  );
  return { columns, data };
}

beforeEach(() => {
  vi.clearAllMocks();
  leads = [lead];
  const settings = {
    eq: (): unknown => settings,
    maybeSingle: async () => ({
      data: { guest_user_checkup_threshold: 2 },
      error: null,
    }),
    select: (): unknown => settings,
  };
  mocks.createAdminClient.mockResolvedValue({
    from: () => settings,
    rpc: async () => ({
      data: leads.map((row) => ({ ...row, total_count: leads.length })),
      error: null,
    }),
  });
});

it('shows email and phone with view_users_private_info', async () => {
  const { columns, data } = await load('view_users_private_info');

  expect(data).toEqual([lead]);
  expect(columns).toEqual(expect.arrayContaining(['email', 'phone']));
});

it('leaves them out without the permission', async () => {
  const { columns, data } = await load();

  expect(data).toEqual([{ ...lead, email: null, gender: null, phone: null }]);
  expect(columns).toContain('full_name');
  expect(columns).not.toContain('email');
  expect(columns).not.toContain('phone');
});

it('leaves out a name that is an email address', async () => {
  leads = [{ ...lead, full_name: EMAIL }];

  expect(JSON.stringify((await load()).data)).not.toContain('@');
  expect((await load('view_users_private_info')).data[0]?.full_name).toBe(
    EMAIL
  );
});
