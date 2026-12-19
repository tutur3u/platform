import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffParentPortal } from './staff-parent-portal';

const deps = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

// Synthetic identifiers only.
const wsId = '7a000000-0000-4000-8000-000000000001';
const staff = { id: '7a000000-0000-4000-8000-000000000002', email: null };
const familyId = '7a000000-0000-4000-8000-000000000003';
const releaseId = '7a000000-0000-4000-8000-000000000006';
const sourceId = '7a000000-0000-4000-8000-000000000005';
const digest = 'b'.repeat(64);
const base = ['manage_users', 'view_users_private_info'];
const reports = 'view_user_groups_reports';
const scores = 'view_user_groups_scores';
const invoices = 'view_invoices';

function allow(...granted: string[]) {
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });
}

function call(
  action: Parameters<typeof handleStaffParentPortal>[3],
  rawBody?: string
) {
  const request = new Request('https://example.test/x', {
    method: rawBody === undefined ? 'GET' : 'POST',
    body: rawBody,
  });
  return handleStaffParentPortal(
    request,
    staff,
    wsId,
    action,
    async () => deps.rpc
  );
}

const revoke = { type: 'revoke', verificationId: familyId } as const;
const preview = { type: 'preview', verificationId: familyId } as const;
const publish = { type: 'publish', verificationId: familyId } as const;

const row = (kind: string) => ({
  kind,
  source_id: sourceId,
  title: kind === 'invoice' ? null : 'Reading',
  grade: null,
  result: null,
  feedback: null,
  invoice_created_at: null,
  amount: null,
  paid_amount: null,
  currency: null,
  digest,
  release_id: null,
  release_state: 'unpublished',
  published_at: null,
  total_items: 4,
  learning_used: 3,
  invoices_used: 1,
});

describe('staff parent portal revoke body', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(...base, reports, scores, invoices);
    deps.rpc.mockResolvedValue({ data: null, error: null });
  });

  it.each([
    ['malformed', '{"releaseId":'],
    ['truncated', `{"releaseId":"${releaseId.slice(0, 12)}`],
    ['literal null', 'null'],
    ['empty object', '{}'],
    [
      'family scope with a release',
      JSON.stringify({ scope: 'family', releaseId }),
    ],
    ['unknown scope', JSON.stringify({ scope: 'all' })],
  ])('refuses a %s body without revoking anything', async (_name, body) => {
    const res = await call(revoke, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_request' });
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('withdraws one release or, only when asked, the whole family', async () => {
    await call(revoke, JSON.stringify({ releaseId }));
    await call(revoke, JSON.stringify({ scope: 'family' }));
    expect(deps.rpc.mock.calls).toEqual([
      [
        'staff_parent_portal_revoke_release',
        {
          p_partner: 'easy',
          p_ws_id: wsId,
          p_verification_id: familyId,
          p_release_id: releaseId,
          p_actor: staff.id,
        },
      ],
      [
        'staff_parent_portal_revoke_family',
        {
          p_partner: 'easy',
          p_ws_id: wsId,
          p_verification_id: familyId,
          p_actor: staff.id,
        },
      ],
    ]);
  });
});

describe('staff parent portal item kinds', () => {
  it('lets staff without any content permission still withdraw', async () => {
    allow(...base);
    deps.rpc.mockResolvedValue({ data: null, error: null });
    expect((await call(revoke, JSON.stringify({ releaseId }))).status).toBe(
      200
    );
    expect(
      (await call(revoke, JSON.stringify({ scope: 'family' }))).status
    ).toBe(200);
    expect(deps.rpc.mock.calls.map((c) => c[0])).toEqual([
      'staff_parent_portal_revoke_release',
      'staff_parent_portal_revoke_family',
    ]);
  });

  it.each([['manage_users'], ['view_users_private_info']])(
    'still refuses a withdrawal without %s',
    async (missing) => {
      allow(...base.filter((p) => p !== missing), reports, scores, invoices);
      expect(
        (await call(revoke, JSON.stringify({ scope: 'family' }))).status
      ).toBe(403);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('refuses staff who can see no kind of item before any database call', async () => {
    allow(...base);
    expect((await call({ type: 'families' })).status).toBe(403);
    expect((await call(preview)).status).toBe(403);
    const body = JSON.stringify({
      items: [{ kind: 'report', id: sourceId, digest }],
    });
    expect((await call(publish, body)).status).toBe(403);
    const verify = JSON.stringify({ linkId: sourceId });
    expect((await call({ type: 'verify' }, verify)).status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [[reports], { r: true, s: false, i: false }],
    [[scores], { r: false, s: true, i: false }],
    [[invoices], { r: false, s: false, i: true }],
    [[reports, scores, invoices], { r: true, s: true, i: true }],
  ])('asks SQL to drop hidden kinds for %j', async (granted, want) => {
    allow(...base, ...granted);
    deps.rpc.mockResolvedValue({ data: [], error: null });
    await call({ type: 'families' });
    await call(preview);
    for (const [, args] of deps.rpc.mock.calls) {
      expect(args).toMatchObject({
        p_include_reports: want.r,
        p_include_scores: want.s,
        p_include_invoices: want.i,
      });
    }
    expect(deps.rpc).toHaveBeenCalledTimes(2);
  });

  it('never returns a kind the staff member cannot see and hides usage', async () => {
    allow(...base, reports);
    deps.rpc.mockResolvedValue({
      data: ['report', 'attempt', 'metric', 'invoice'].map(row),
      error: null,
    });
    const body = await (await call(preview)).json();
    expect(body.items.map((item: { kind: string }) => item.kind)).toEqual([
      'report',
    ]);
    expect(body).toMatchObject({
      canViewReports: true,
      canViewScores: false,
      canViewInvoices: false,
      usage: null,
    });
  });

  it.each([[reports], [scores]])(
    'hides learning usage from staff who see only %s',
    async (granted) => {
      allow(...base, granted, invoices);
      deps.rpc.mockResolvedValue({ data: [row('invoice')], error: null });
      expect((await (await call(preview)).json()).usage).toBeNull();
    }
  );

  it('shows learning usage only to staff who see reports and scores', async () => {
    allow(...base, reports, scores);
    deps.rpc.mockResolvedValue({ data: [row('report')], error: null });
    expect((await (await call(preview)).json()).usage).toEqual({
      learning: 3,
      learningMax: 50,
      invoices: null,
      invoicesMax: 50,
    });
  });

  it.each([
    [[reports], 'attempt'],
    [[reports], 'metric'],
    [[scores], 'report'],
    [[reports, scores], 'invoice'],
  ])('with %j refuses to publish a %s', async (granted, kind) => {
    allow(...base, ...granted);
    const body = JSON.stringify({ items: [{ kind, id: sourceId, digest }] });
    const res = await call(publish, body);
    expect(res.status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('publishes the kinds the staff member can see', async () => {
    allow(...base, scores);
    deps.rpc.mockResolvedValue({ data: 2, error: null });
    const body = JSON.stringify({
      items: [
        { kind: 'attempt', id: sourceId, digest },
        { kind: 'metric', id: releaseId, digest },
      ],
    });
    expect(await (await call(publish, body)).json()).toEqual({ published: 2 });
  });
});
