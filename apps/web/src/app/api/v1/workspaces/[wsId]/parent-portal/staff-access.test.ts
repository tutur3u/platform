import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleStaffParentPortal,
  type StaffParentPortalAction,
} from './staff-parent-portal';

const deps = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  groups: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => ({
  CONTACTS_EDUCATION_EXTRAS: true,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/users-core/routes/users/reports/group-read-access', () => ({
  getPortalTeacherGroupIds: deps.groups,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const uuid = (n: number) =>
  `7e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const verificationId = uuid(5);
const call = (action: StaffParentPortalAction, body?: unknown) =>
  handleStaffParentPortal(
    new Request('https://example.test/x', {
      method: body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    { id: uuid(2) },
    'route-ws',
    action,
    async () => deps.rpc
  );
const called = () => deps.rpc.mock.calls.map(([fn]) => fn);

describe('one family, for staff who only send reports', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const granted = [
      'send_user_group_report_emails',
      'send_user_group_post_emails',
      'view_user_groups_reports',
      'view_user_groups_posts',
      'view_user_groups_scores',
      'update_user_groups_scores',
      'view_invoices',
    ];
    deps.getPermissions.mockResolvedValue({
      wsId: uuid(1),
      containsPermission: (permission: string) => granted.includes(permission),
    });
    deps.groups.mockResolvedValue([uuid(3)]);
  });

  it('leaves verifying, families, invoices and stopping to managers', async () => {
    for (const [action, body] of [
      [{ type: 'families' }],
      [{ type: 'verify' }, { linkId: uuid(6) }],
      [{ type: 'preview', verificationId }],
      [{ type: 'publish', verificationId }, { items: [] }],
      [{ type: 'invoice', verificationId, invoiceId: uuid(7) }],
      [{ type: 'revoke', verificationId }, { scope: 'family' }],
    ] as [StaffParentPortalAction, unknown?][]) {
      expect((await call(action, body)).status).toBe(403);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('hides family and release status when a retained teacher row is archived', async () => {
    deps.rpc.mockImplementation(async (fn, args) => {
      expect(fn).toBe('staff_parent_portal_within');
      expect(args.p_actor).toBe(uuid(2));
      expect(args.p_group_ids).toEqual([uuid(3)]);
      return { data: false, error: null };
    });
    for (const family of [verificationId, uuid(8), uuid(9)]) {
      const comment = await call(
        { type: 'comment', verificationId: family },
        { kind: 'metric', id: uuid(7), comment: 'Well done' }
      );
      const revoke = await call(
        { type: 'revoke', verificationId: family },
        { releaseId: uuid(7) }
      );
      for (const response of [comment, revoke]) {
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: 'not_found' });
      }
    }
    expect(deps.rpc).toHaveBeenCalledTimes(6);
  });

  it.each([
    [{ type: 'records', verificationId, reportId: uuid(7) }],
    [{ type: 'daily', verificationId, postId: uuid(7) }],
    [
      { type: 'comment', verificationId },
      { kind: 'metric', id: uuid(7), comment: 'Well done' },
    ],
    [{ type: 'revoke', verificationId }, { releaseId: uuid(7) }],
  ] as [StaffParentPortalAction, unknown?][])(
    '%o reaches only their own classes',
    async (action, body) => {
      deps.rpc.mockResolvedValue({ data: false, error: null });
      expect((await call(action, body)).status).toBe(404);
      expect(called()).toEqual(['staff_parent_portal_within']);
      expect(deps.rpc.mock.calls[0]?.[1]).toMatchObject({
        p_verification_id: verificationId,
        p_actor: uuid(2),
        p_group_ids: [uuid(3)],
      });
      deps.rpc.mockResolvedValue({ data: true, error: null });
      await call(action, body);
      expect(called()).toHaveLength(3);
    }
  );
});
