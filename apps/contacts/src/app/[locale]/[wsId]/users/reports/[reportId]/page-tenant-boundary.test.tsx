import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  permissions: vi.fn(),
  filter: vi.fn(() => null),
  editor: vi.fn(() => null),
  select: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/ui/custom/user-filters', () => ({ Filter: mocks.filter }));
vi.mock('./editable-report-preview', () => ({ default: mocks.editor }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: () => {
    throw new Error('redirect');
  },
}));

import { REPORT_DETAIL_FIELDS } from '@tuturuuu/users-core/reports/screen-fields';
import Page from './page';

const ws = 'workspace-1';
const row = (id: string, user = ws, group: string | null = ws) => ({
  id,
  user_ws_id: user,
  group_ws_id: group,
  user_id: 'learner-1',
  group_id: 'group-1',
  title: id,
  content: 'Synthetic lesson',
  feedback: 'Synthetic human feedback',
  created_at: '2026-10-01T00:00:00Z',
  report_approval_status: 'PENDING',
});
let reports: (ReturnType<typeof row> & {
  user_email?: string | null;
})[];
let allowed: boolean;
let privateInfo: boolean;
let privateReads: number;
function reportQuery() {
  privateReads++;
  const filters: [string, unknown][] = [];
  let single = false;
  const result = () => {
    const matches = reports.filter((r) =>
      filters.every(([key, value]) => r[key as keyof typeof r] === value)
    );
    return {
      data: single ? (matches[0] ?? null) : matches,
      count: matches.length,
      error: null,
    };
  };
  const q = {
    select: (columns: string) => {
      mocks.select(columns);
      return q;
    },
    order: () => q,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return q;
    },
    maybeSingle: () => {
      single = true;
      return q;
    },
    then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
      Promise.resolve(result()).then(resolve),
  };
  return q;
}
function publicQuery(data: unknown[]) {
  const q = {
    in: () => q,
    select: () => q,
    eq: () => q,
    order: () => q,
    then: (
      resolve: (value: {
        data: unknown[];
        count: number;
        error: null;
      }) => unknown
    ) =>
      Promise.resolve({ data, count: data.length, error: null }).then(resolve),
  };
  return q;
}
function find(node: ReactNode, type: unknown, tag?: string): any {
  if (Array.isArray(node))
    return node.map((child) => find(child, type, tag)).find(Boolean);
  if (!isValidElement(node)) return null;
  const props = node.props as { children?: ReactNode; tag?: string };
  if (node.type === type && (!tag || props.tag === tag)) return node;
  return find(props.children, type, tag);
}
const load = (id: string) =>
  Page({
    params: Promise.resolve({ wsId: ws, reportId: id }),
    searchParams: Promise.resolve({ q: '', page: '1', pageSize: '20' }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  allowed = true;
  privateInfo = false;
  privateReads = 0;
  reports = [
    row('own'),
    row('foreign-group', ws, 'workspace-2'),
    row('null-group', ws, null),
    row('foreign-subject', 'workspace-2'),
  ];
  mocks.permissions.mockImplementation(async () => ({
    containsPermission: (permission: string) =>
      allowed &&
      (permission === 'view_user_groups_reports' ||
        (privateInfo && permission === 'view_users_private_info')),
  }));
  mocks.createAdminClient.mockResolvedValue({
    schema: () => ({ from: reportQuery }),
    from: (table: string) =>
      publicQuery(
        table === 'workspace_configs'
          ? []
          : [{ id: 'group-1', name: 'Synthetic group' }]
      ),
    rpc: () =>
      publicQuery([
        { id: 'learner-1', full_name: 'Synthetic learner', archived: false },
      ]),
  });
});
describe('Contacts actual report detail tenant boundary', () => {
  for (const id of ['foreign-group', 'null-group', 'foreign-subject']) {
    it(`returns not found for ${id} instead of exposing report content`, async () => {
      await expect(load(id)).rejects.toThrow('not-found');
    });
  }
  it('renders own detail but excludes foreign/null group sibling history', async () => {
    const page = await load('own');
    expect(find(page, mocks.editor).props.report.id).toBe('own');
    const history = find(page, mocks.filter, 'reportId');
    expect(
      history.props.options.map((option: { value: string }) => option.value)
    ).toEqual(['own']);
    expect(mocks.select.mock.calls).toEqual([
      [REPORT_DETAIL_FIELDS],
      ['id, title'],
    ]);
  });
  describe('private fields', () => {
    const contact = {
      creator_email: 'teacher@example.invalid',
      creator_full_name: 'teacher@example.invalid',
      last_delivery_error: 'Rejected: student@example.invalid',
      modifier_email: 'editor@example.invalid',
      user_email: 'student@example.invalid',
      user_full_name: 'Synthetic learner',
      user_note: 'Private note',
    };
    const shown = {
      content: 'Synthetic lesson',
      created_at: '2026-10-01T00:00:00Z',
      feedback: 'Synthetic human feedback',
      group_id: 'group-1',
      group_name: 'No group',
      id: 'own',
      report_approval_status: 'PENDING',
      title: 'own',
      user_id: 'learner-1',
      user_name: 'Synthetic learner',
    };
    const editorReport = async () =>
      find(await load('own'), mocks.editor).props.report;

    it('sends no email or private note to the editor', async () => {
      reports = [{ ...row('own'), ...contact }];
      const report = await editorReport();
      expect(JSON.stringify(report)).not.toMatch(/@|private/i);
      expect(report).toEqual({
        ...shown,
        last_delivery_error: 'Rejected: [hidden]',
      });
    });

    it('keeps them for viewers with contact details', async () => {
      privateInfo = true;
      reports = [{ ...row('own'), ...contact }];
      const report = await editorReport();
      expect(report).toEqual({
        ...shown,
        creator_name: 'teacher@example.invalid',
        last_delivery_error: contact.last_delivery_error,
        user_note: 'Private note',
      });
    });
  });
  it('denies missing permission before report reads', async () => {
    allowed = false;
    await expect(load('own')).rejects.toThrow('not-found');
    expect(privateReads).toBe(0);
  });
});
