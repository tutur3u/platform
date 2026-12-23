import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  client: vi.fn(() => null),
  createAdminClient: vi.fn(),
  permissions: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: mocks.permissions,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./client', () => ({ default: mocks.client }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));

import Page from './page';

const EMAIL = 'lead@example.invalid';
let lead: { email: string | null; full_name: string; note: string };

/** Answers with only the columns that were asked for, like the database. */
function leadQuery() {
  let columns: string[] = [];
  let withEmail = false;
  const q = {
    select: (list: string): unknown => {
      mocks.select(list);
      columns = list.split(', ');
      return q;
    },
    eq: (): unknown => q,
    not: (): unknown => {
      withEmail = true;
      return q;
    },
    neq: (): unknown => q,
    maybeSingle: async () => ({
      data: Object.fromEntries(
        Object.entries({ id: 'lead-1', ...lead }).filter(([key]) =>
          columns.includes(key)
        )
      ),
    }),
    // oxlint-disable-next-line unicorn/no-thenable
    then: (resolve: (value: { count: number }) => unknown) => {
      const count = withEmail && !lead.email ? 0 : 1;
      return Promise.resolve({ count }).then(resolve);
    },
  };
  return q;
}

function emptyQuery() {
  const result = Promise.resolve({ data: null });
  const q = Object.assign(result, {
    eq: (): unknown => q,
    maybeSingle: () => result,
    select: (): unknown => q,
  });
  return q;
}

function findClient(node: ReactNode): ReactElement | null {
  if (Array.isArray(node)) return node.map(findClient).find(Boolean) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (node.type === mocks.client) return node;
  return findClient(node.props.children);
}

async function loadClientProps(...allowed: string[]) {
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      ['create_lead_generations', ...allowed].includes(permission),
  });
  const wrapper = (await Page({
    params: Promise.resolve({ locale: 'en', userId: 'lead-1', wsId: 'ws-1' }),
  })) as ReactElement<{
    children: (props: {
      userId: string;
      workspace: { name: string };
      wsId: string;
    }) => Promise<ReactNode>;
  }>;
  const tree = await wrapper.props.children({
    userId: 'lead-1',
    workspace: { name: 'Synthetic Center' },
    wsId: 'ws-1',
  });
  return findClient(tree)?.props;
}

beforeEach(() => {
  vi.clearAllMocks();
  lead = { email: EMAIL, full_name: 'Minh An', note: 'private note' };
  mocks.createAdminClient.mockResolvedValue({
    from: (table: string) =>
      table === 'workspace_users' ? leadQuery() : emptyQuery(),
    rpc: async () => ({ data: { eligible: true }, error: null }),
  });
});

describe('follow-up page', () => {
  it('has the email and note with view_users_private_info', async () => {
    await expect(
      loadClientProps('view_users_private_info')
    ).resolves.toMatchObject({
      hasHiddenEmail: false,
      userEmail: EMAIL,
      userName: 'Minh An',
      userNote: 'private note',
      workspaceName: 'Synthetic Center',
    });
  });

  it('neither reads nor sends them without the permission', async () => {
    const props = await loadClientProps();

    expect(props).toMatchObject({ hasHiddenEmail: true, userName: 'Minh An' });
    expect(JSON.stringify(props)).not.toMatch(/@|private note/);
    expect(mocks.select.mock.calls.flat().join()).not.toMatch(/email|note/);
  });

  it('leaves out a name that is an email address', async () => {
    lead.full_name = EMAIL;

    expect(JSON.stringify(await loadClientProps())).not.toContain('@');
  });

  it('knows when there is no email', async () => {
    lead.email = null;

    await expect(loadClientProps()).resolves.toMatchObject({
      hasHiddenEmail: false,
    });
  });
});
