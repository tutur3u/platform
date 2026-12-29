import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffReports } from './staff-reports';

const deps = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  groups: vi.fn(),
  rpc: vi.fn(),
}));
const gate = vi.hoisted(() => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => gate);
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/users-core/routes/users/reports/group-read-access', () => ({
  getPortalTeacherGroupIds: deps.groups,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

// Synthetic identifiers only.
const uuid = (n: number) =>
  `7d000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const staff = { id: uuid(2), email: null };
const digest = 'a'.repeat(64);
const allow = (...granted: string[]) =>
  deps.getPermissions.mockResolvedValue({
    wsId: uuid(1),
    containsPermission: (permission: string) => granted.includes(permission),
  });
const item = (n: number, kind = 'report') => ({
  kind,
  id: uuid(n),
  contactId: uuid(100 + n),
});
const family = (
  n: number,
  state = 'new',
  parentName: string | null = null
) => ({
  verificationId: uuid(n),
  parentName,
  state,
  digest: String(n % 10).repeat(64),
  expectedVersion: state === 'new' ? null : uuid(70),
  attachmentDigest: 'c'.repeat(64),
});
const target = (n: number, over: Record<string, unknown> = {}) => ({
  ...item(n),
  childName: `Child ${n}`,
  digest,
  reason: null,
  families: [family(50, 'new', 'Alex')],
  ...over,
});
const call = (action: 'status' | 'send', items: unknown, query = '') =>
  handleStaffReports(
    new Request(`https://example.test/x${query}`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
    staff,
    'route-ws',
    action,
    async () => deps.rpc
  );
const answer = (
  targets: unknown[],
  publish: (args: Record<string, unknown>) => unknown = () => ({
    data: { published: 1, added: [] },
    error: null,
  })
) =>
  deps.rpc.mockImplementation(async (fn, args) =>
    fn === 'staff_parent_portal_targets'
      ? { data: { items: targets }, error: null }
      : publish(args)
  );
const published = () =>
  deps.rpc.mock.calls
    .filter(([fn]) => fn === 'staff_parent_portal_publish_with_details')
    .map(([, args]) => args);

describe('sharing from the reports page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(
      'send_user_group_report_emails',
      'view_user_groups_reports',
      'view_user_groups_scores'
    );
    deps.groups.mockResolvedValue([uuid(3)]);
  });

  it.each([
    ['report', 'send_user_group_report_emails'],
    ['daily', 'send_user_group_post_emails'],
    ['report', 'view_user_groups_reports'],
    ['daily', 'view_user_groups_posts'],
  ])('denies %s status and send with only %s', async (kind, permission) => {
    allow(permission);
    expect((await call('status', [item(9, kind)])).status).toBe(403);
    expect((await call('send', [{ ...item(9, kind), digest }])).status).toBe(
      403
    );
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('does not reveal family status to managers without private access', async () => {
    allow(
      'manage_users',
      'send_user_group_report_emails',
      'view_user_groups_reports'
    );
    expect((await call('status', [item(9)])).status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('requires the corresponding permission for each kind', async () => {
    answer([]);
    expect((await call('status', [item(9)])).status).toBe(200);
    expect((await call('status', [item(9, 'daily')])).status).toBe(403);
    allow('send_user_group_post_emails', 'view_user_groups_posts');
    expect((await call('status', [item(9, 'daily')])).status).toBe(200);
    expect((await call('status', [item(9), item(8, 'daily')])).status).toBe(
      403
    );
    allow('manage_users', 'view_users_private_info');
    expect((await call('status', [item(9)])).status).toBe(403);
    deps.getPermissions.mockResolvedValue(null);
    expect((await call('status', [item(9)])).status).toBe(404);
  });

  it('asks about the classes staff can read and hides parent names', async () => {
    answer([target(9)]);
    const body = await (await call('status', [item(9)])).json();
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_targets', {
      p_partner: 'easy',
      p_ws_id: uuid(1),
      p_items: [item(9)],
      p_actor: staff.id,
      p_group_ids: [uuid(3)],
      p_include_posts: false,
      p_include_attendance: false,
    });
    // What a send needs for each family stays on the server.
    expect(body.items[0].families).toEqual([
      { verificationId: uuid(50), parentName: null, state: 'new' },
    ]);
    allow(
      'send_user_group_report_emails',
      'view_user_groups_reports',
      'view_users_private_info'
    );
    const named = await (await call('status', [item(9)])).json();
    expect(named.items[0].families[0].parentName).toBe('Alex');
  });

  it('sends each family once and answers for every report', async () => {
    answer(
      [
        target(9, {
          families: [family(50), family(51, 'changed')],
        }),
        target(10),
        target(11, { reason: 'pending' }),
        target(12, { digest: 'b'.repeat(64) }),
        target(13, {
          families: [family(52, 'seen')],
        }),
      ],
      (args) =>
        args.p_verification_id === uuid(51)
          ? { data: null, error: { code: '54000' } }
          : { data: { published: 2, added: [] }, error: null }
    );
    const response = await call(
      'send',
      [9, 10, 11, 12, 13, 14].map((n) => ({ ...item(n), digest }))
    );
    const results = (await response.json()).results as {
      sent: number;
      error: string | null;
    }[];
    expect(results.map(({ error, sent }) => [sent, error])).toEqual([
      [1, 'guardian_limit'],
      [1, null],
      [0, 'pending'],
      [0, 'preview_stale'],
      [0, null],
      [0, 'not_found'],
    ]);
    expect(published()).toHaveLength(2);
    expect(published()[0]).toMatchObject({
      p_verification_id: uuid(50),
      p_actor: staff.id,
      p_items: [9, 10].map((n) => ({
        kind: 'report',
        id: uuid(n),
        digest: '0'.repeat(64),
        expectedVersion: null,
        attachmentDigest: 'c'.repeat(64),
      })),
      p_include_scores: false,
      p_include_posts: false,
      p_include_attendance: false,
    });
  });

  it('is closed while the education extras are off', async () => {
    gate.CONTACTS_EDUCATION_EXTRAS = false;
    try {
      expect((await call('status', [item(9)])).status).toBe(404);
      expect(deps.rpc).not.toHaveBeenCalled();
    } finally {
      gate.CONTACTS_EDUCATION_EXTRAS = true;
    }
  });

  it('refuses an unclear request before reading anything', async () => {
    for (const items of [
      [],
      [item(9), item(9)],
      [{ ...item(9), kind: 'invoice' }],
      [{ ...item(9), verificationId: uuid(50) }],
      Array.from({ length: 101 }, (_, n) => item(n)),
    ]) {
      expect((await call('status', items)).status).toBe(400);
    }
    expect((await call('send', [item(9)])).status).toBe(400);
    expect((await call('status', [item(9)], '?ws=x')).status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('says when the portal is off or the answer is not understood', async () => {
    deps.rpc.mockResolvedValue({ data: null, error: { code: '0A000' } });
    const off = await call('status', [item(9)]);
    expect([off.status, (await off.json()).code]).toEqual([
      403,
      'portal_disabled',
    ]);
    answer([target(9, { email: 'x' })]);
    expect((await call('status', [item(9)])).status).toBe(503);
  });
});
