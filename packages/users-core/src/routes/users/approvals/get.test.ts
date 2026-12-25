import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  privateFrom: vi.fn(),
  bulkValue: null as string | null,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));

import { handleGetApprovalsRequest } from './get';

const actor = { email: 'approver@example.com', id: 'platform-user-1' };
const context = { params: Promise.resolve({ wsId: 'workspace-alias' }) };

function createQueryBuilder<T>(result: T) {
  const builder = Promise.resolve(result) as Promise<T> & {
    eq: ReturnType<typeof vi.fn>;
    order: ReturnType<typeof vi.fn>;
    range: ReturnType<typeof vi.fn>;
  };
  builder.eq = vi.fn();
  builder.order = vi.fn();
  builder.range = vi.fn();
  builder.eq.mockReturnValue(builder);
  builder.order.mockReturnValue(builder);
  builder.range.mockResolvedValue(result);
  return builder;
}

function reportRow(
  overrides: Partial<Record<string, unknown>> = {}
): Record<string, unknown> {
  return {
    approved_at: null,
    content: 'Reviewed the weekly lesson.',
    created_at: '2026-07-20T09:00:00.000Z',
    creator_display_name: null,
    creator_email: null,
    creator_full_name: null,
    creator_id: 'creator-1',
    feedback: null,
    group_id: 'group-1',
    group_name: 'Advanced Vietnamese Group',
    id: 'report-1',
    modifier_display_name: null,
    modifier_email: null,
    modifier_full_name: null,
    rejection_reason: null,
    rejected_at: null,
    report_approval_status: 'PENDING',
    score: null,
    scores: null,
    title: 'Weekly report',
    updated_by: 'creator-1',
    user_display_name: null,
    user_email: null,
    user_full_name: null,
    user_id: 'recipient-1',
    ...overrides,
  };
}

describe('Contacts approvals GET handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bulkValue = null;
    mocks.normalizeWorkspaceId.mockResolvedValue('workspace-1');
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_reports',
    });
  });

  function mockReportRows(rows: Record<string, unknown>[]) {
    const countQuery = createQueryBuilder({
      count: rows.length,
      error: null,
    });
    const dataQuery = createQueryBuilder({ data: rows, error: null });
    const select = vi.fn((_columns: string, options?: { head?: boolean }) =>
      options?.head ? countQuery : dataQuery
    );
    mocks.privateFrom.mockReturnValue({ select });
    mocks.createAdminClient.mockResolvedValue({
      schema: vi.fn().mockReturnValue({ from: mocks.privateFrom }),
      from: vi.fn(() => {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({
            data: mocks.bulkValue === null ? null : { value: mocks.bulkValue },
            error: null,
          }),
        };
        return query;
      }),
    });
    return { select };
  }

  async function getReports() {
    const request = new Request(
      'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals?kind=reports'
    );
    const response = await handleGetApprovalsRequest(request, context, actor);
    expect(response.status).toBe(200);
    return response.json();
  }

  it.each([null, 'false', 'true'])(
    'returns exact saved bulk approval policy %j',
    async (value) => {
      mocks.bulkValue = value;
      mockReportRows([]);
      expect((await getReports()).bulkApprovalEnabled).toBe(value === 'true');
    }
  );

  it('prefers full names for report recipients and creators', async () => {
    mockReportRows([
      reportRow({
        creator_display_name: 'Creator Display',
        creator_email: 'creator@example.com',
        creator_full_name: 'Creator Full',
        modifier_display_name: 'Modifier Display',
        user_display_name: 'Recipient Display',
        user_email: 'recipient@example.com',
        user_full_name: 'Recipient Full',
      }),
    ]);

    const body = await getReports();

    expect(body.items[0]).toMatchObject({
      creator_name: 'Creator Full',
      modifier_name: 'Modifier Display',
      user_name: 'Recipient Full',
    });
  });

  it('returns neither emails nor addresses as names without the permission', async () => {
    mockReportRows([
      reportRow({
        creator_email: 'creator@example.com',
        modifier_full_name: 'modifier@example.com',
        user_display_name: 'Recipient Display',
        user_email: 'recipient@example.com',
        user_full_name: 'recipient@example.com',
      }),
    ]);

    const body = await getReports();

    expect(JSON.stringify(body)).not.toContain('@');
    expect(body.items[0]).toMatchObject({
      creator_name: null,
      has_user_email: true,
      modifier_name: null,
      user_name: 'Recipient Display',
    });
  });

  it('falls back through display names and emails for historical reports', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        ['approve_reports', 'view_users_private_info'].includes(permission),
    });
    const { select } = mockReportRows([
      reportRow({
        creator_display_name: 'Creator Display',
        id: 'report-display',
        user_display_name: 'Recipient Display',
      }),
      reportRow({
        creator_email: 'creator@example.com',
        id: 'report-email',
        modifier_email: null,
        user_email: 'recipient@example.com',
      }),
    ]);

    const body = await getReports();

    expect(body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          creator_name: 'Creator Display',
          id: 'report-display',
          user_name: 'Recipient Display',
        }),
        expect.objectContaining({
          creator_name: 'creator@example.com',
          id: 'report-email',
          modifier_name: 'creator@example.com',
          user_name: 'recipient@example.com',
        }),
      ])
    );
    expect(
      select.mock.calls.some(([columns]) =>
        String(columns).includes('creator_display_name')
      )
    ).toBe(true);
    expect(
      select.mock.calls.some(([columns]) =>
        String(columns).includes('user_email')
      )
    ).toBe(true);
  });

  it('keeps unresolved historical names nullable for localized UI fallbacks', async () => {
    mockReportRows([reportRow()]);

    const body = await getReports();

    expect(body.items[0]).toMatchObject({
      creator_name: null,
      modifier_name: null,
      user_name: null,
    });
  });

  it('shows approvers the homework with this student results', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'approve_posts',
    });
    const [done, unchecked] = [
      '5b1f3a52-6c1d-4c8e-9a51-0d1c2b3a4f5e',
      '0c9e7d14-2f7b-4b0a-8f43-7a6b5c4d3e2f',
    ].map((id, index) => ({
      description: null,
      id,
      max_score: index ? null : 10,
      title: `Item ${index + 1}`,
    }));
    const rows = [
      {
        approval_status: 'PENDING',
        homework_results: { [done!.id]: { completed: true, score: 8 } },
        is_completed: false,
        notes: null,
        post: {
          content: 'Lesson',
          homework_content: [done, unchecked],
          id: 'post-1',
          notes: null,
          title: 'Unit 1',
        },
        post_id: 'post-1',
        user_id: 'recipient-1',
      },
    ];
    mockReportRows(rows);
    const queue = Object.assign(Promise.resolve({ data: [], error: null }), {
      eq: () => queue,
      in: () => queue,
      select: () => queue,
    });
    const admin = await mocks.createAdminClient();
    mocks.createAdminClient.mockResolvedValue({ ...admin, from: () => queue });

    const response = await handleGetApprovalsRequest(
      new Request(
        'https://contacts.tuturuuu.com/api/v1/workspaces/workspace-alias/users/approvals?kind=posts'
      ),
      context,
      actor
    );
    const [item] = (await response.json()).items;
    expect(item.homework).toEqual([
      { ...done, completed: true, score: 8 },
      { ...unchecked, completed: null, score: null },
    ]);
    expect(item.reviewed).toMatch(/^[0-9a-f]{64}$/u);
  });
});
