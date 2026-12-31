const extras = vi.hoisted(() => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => extras);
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
const linkId = '7a000000-0000-4000-8000-000000000004';
const sourceId = '7a000000-0000-4000-8000-000000000005';
const digest = 'a'.repeat(64);
// Report and score access; each test adds or drops invoice access.
const learning = ['view_user_groups_reports', 'view_user_groups_scores'];

function allow(...granted: string[]) {
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });
}

function call(
  action: Parameters<typeof handleStaffParentPortal>[3],
  init?: { body?: unknown; url?: string }
) {
  const request = new Request(init?.url ?? 'https://example.test/x', {
    method: init?.body === undefined ? 'GET' : 'POST',
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return handleStaffParentPortal(
    request,
    staff,
    wsId,
    action,
    async () => deps.rpc
  );
}

const previewRow = (kind: string, state = 'unpublished') => ({
  kind,
  source_id: sourceId,
  result: kind === 'report' ? 'Strong progress' : null,
  feedback: kind === 'report' ? 'Read every day' : null,
  invoice_created_at: kind === 'invoice' ? '2026-12-12T20:00:00+00:00' : null,
  title: kind === 'invoice' ? null : 'Reading',
  grade: kind === 'invoice' ? null : '8',
  amount: kind === 'invoice' ? '150000' : null,
  paid_amount: kind === 'invoice' ? '50000' : null,
  currency: kind === 'invoice' ? 'VND' : null,
  digest,
  release_id: null,
  release_state: state,
  published_at: null,
});

describe('staff parent portal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(
      'manage_users',
      'view_users_private_info',
      'view_invoices',
      'send_user_group_report_emails',
      ...learning
    );
  });

  it.each([['manage_users'], ['view_users_private_info']])(
    'denies staff without %s before any database call',
    async (missing) => {
      allow(
        ...['manage_users', 'view_users_private_info'].filter(
          (p) => p !== missing
        ),
        'view_invoices',
        ...learning
      );
      for (const action of [
        { type: 'families' as const },
        { type: 'preview' as const, verificationId: familyId },
      ]) {
        expect((await call(action)).status).toBe(403);
      }
      expect(
        (
          await call(
            { type: 'publish', verificationId: familyId },
            { body: { items: [{ kind: 'report', id: sourceId, digest }] } }
          )
        ).status
      ).toBe(403);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  it('hides non-members of the workspace', async () => {
    deps.getPermissions.mockResolvedValue(null);
    expect((await call({ type: 'families' })).status).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('records a verification for the fixed partner and the signed-in staff', async () => {
    deps.rpc.mockResolvedValue({ data: familyId, error: null });
    const res = await call(
      { type: 'verify' },
      { body: { linkId: linkId.toUpperCase() } }
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ verificationId: familyId });
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_verify', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_link_id: linkId,
      p_actor: staff.id,
    });
  });

  it('rejects client-supplied partner, actor or workspace fields', async () => {
    for (const body of [
      { linkId, partner: 'other' },
      { linkId, actor: linkId },
      { linkId, wsId },
    ]) {
      expect((await call({ type: 'verify' }, { body })).status).toBe(400);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('previews without publishing and hides invoices from staff without view_invoices', async () => {
    allow('manage_users', 'view_users_private_info', ...learning);
    deps.rpc.mockResolvedValue({
      data: [previewRow('report'), previewRow('invoice')],
      error: null,
    });
    const res = await call({ type: 'preview', verificationId: familyId });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await res.json();
    expect(body.items.map((i: { kind: string }) => i.kind)).toEqual(['report']);
    expect(deps.rpc).toHaveBeenCalledTimes(1);
    expect(body.items[0]).toMatchObject({
      result: 'Strong progress',
      feedback: 'Read every day',
      invoice_created_at: null,
    });
    expect(deps.rpc.mock.calls[0]?.[0]).toBe(
      'staff_parent_portal_preview_checked'
    );
  });

  it('publishes only the explicitly selected items for one family', async () => {
    deps.rpc.mockResolvedValue({ data: 1, error: null });
    const items = [{ kind: 'invoice', id: sourceId, digest }];
    const res = await call(
      { type: 'publish', verificationId: familyId },
      { body: { items } }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ published: 1 });
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_publish_checked',
      {
        p_partner: 'easy',
        p_ws_id: wsId,
        p_verification_id: familyId,
        p_actor: staff.id,
        p_items: items,
      }
    );
  });

  it('refuses empty, unbounded or undigested publications', async () => {
    for (const body of [
      { items: [] },
      {},
      { items: [{ kind: 'report', id: sourceId }] },
      { items: [{ kind: 'note', id: sourceId, digest }] },
      {
        items: Array.from({ length: 101 }, () => ({
          kind: 'report',
          id: sourceId,
          digest,
        })),
      },
    ]) {
      expect(
        (await call({ type: 'publish', verificationId: familyId }, { body }))
          .status
      ).toBe(400);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('refuses invoice publication without view_invoices', async () => {
    allow('manage_users', 'view_users_private_info', ...learning);
    const res = await call(
      { type: 'publish', verificationId: familyId },
      { body: { items: [{ kind: 'invoice', id: sourceId, digest }] } }
    );
    expect(res.status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each(['40001', 'PT409'])(
    'maps a changed source to 409 so staff must preview again (%s)',
    async (code) => {
      deps.rpc.mockResolvedValue({ data: null, error: { code } });
      const res = await call(
        { type: 'publish', verificationId: familyId },
        { body: { items: [{ kind: 'metric', id: sourceId, digest }] } }
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'preview_stale' });
    }
  );

  it('returns 404 for malformed family ids and unknown families', async () => {
    expect(
      (await call({ type: 'preview', verificationId: 'nope' })).status
    ).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
    deps.rpc.mockResolvedValue({ data: null, error: { code: 'P0002' } });
    expect(
      (await call({ type: 'preview', verificationId: familyId })).status
    ).toBe(404);
  });

  it('rejects query parameters', async () => {
    const res = await call(
      { type: 'families' },
      { url: 'https://example.test/x?ws=other' }
    );
    expect(res.status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('treats an unexpected database shape as unavailable', async () => {
    deps.rpc.mockResolvedValue({ data: [{ kind: 'x' }], error: null });
    expect((await call({ type: 'families' })).status).toBe(503);
  });
});

const familyRow = (over: Record<string, unknown> = {}) => ({
  link_id: linkId,
  contact_id: sourceId,
  child_name: 'Sam',
  parent_name: 'Alex',
  accepted_at: '2026-12-13T08:00:00+00:00',
  verification_id: familyId,
  verified_at: '2026-12-13T08:01:00+00:00',
  revoked_at: null,
  active_releases: 3,
  ...over,
});

describe('staff parent portal paging, counts and eligibility', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(
      'manage_users',
      'view_users_private_info',
      'view_invoices',
      'send_user_group_report_emails',
      ...learning
    );
  });

  it('lists the first page of families by default and fills the new fields', async () => {
    deps.rpc.mockResolvedValue({ data: [familyRow()], error: null });
    const res = await call({ type: 'families' });
    expect(res.status).toBe(200);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_families', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_search: null,
      p_limit: 50,
      p_offset: 0,
      p_include_invoices: true,
      p_include_reports: true,
      p_include_scores: true,
    });
    expect(await res.json()).toEqual({
      families: [{ ...familyRow(), hidden_releases: 0, eligible: true }],
      page: { limit: 50, offset: 0, total: 1 },
    });
  });

  it('excludes invoice counts from families when staff lack view_invoices', async () => {
    allow('manage_users', 'view_users_private_info', ...learning);
    deps.rpc.mockResolvedValue({
      data: [familyRow({ active_releases: 0, hidden_releases: 0 })],
      error: null,
    });
    const res = await call({ type: 'families' });
    expect(res.status).toBe(200);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_families', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_search: null,
      p_limit: 50,
      p_offset: 0,
      p_include_invoices: false,
      p_include_reports: true,
      p_include_scores: true,
    });
  });

  it('pages and searches families, reports the total and hides the row counter', async () => {
    deps.rpc.mockResolvedValue({
      data: [
        familyRow({
          active_releases: 1,
          hidden_releases: 2,
          eligible: false,
          total_families: '120',
        }),
      ],
      error: null,
    });
    const res = await call(
      { type: 'families' },
      { url: 'https://example.test/x?q=%20Sam%20&offset=50&limit=25' }
    );
    expect(deps.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_search: 'Sam',
      p_limit: 25,
      p_offset: 50,
    });
    const body = await res.json();
    expect(body.page).toEqual({ limit: 25, offset: 50, total: 120 });
    expect(body.families[0]).toMatchObject({
      active_releases: 1,
      hidden_releases: 2,
      eligible: false,
    });
    expect(body.families[0]).not.toHaveProperty('total_families');
  });

  it.each([
    ['families', 'limit=0'],
    ['families', 'limit=101'],
    ['families', 'offset=-1'],
    ['families', 'offset=abc'],
    ['families', 'offset=1&offset=2'],
    ['families', 'q='],
    ['families', 'q=%20%20'],
    ['families', 'partner=other'],
    ['families', 'ws_id=other'],
    ['preview', 'limit=201'],
    ['preview', 'kind=note'],
    ['preview', 'kind=report&kind=metric'],
    ['preview', 'q=Sam'],
  ] as const)(
    'rejects the %s query ?%s before any database call',
    async (type, query) => {
      const action =
        type === 'families'
          ? ({ type: 'families' } as const)
          : ({ type: 'preview', verificationId: familyId } as const);
      const res = await call(action, {
        url: `https://example.test/x?${query}`,
      });
      expect(res.status).toBe(400);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  it('refuses any query on verify, publish and revoke', async () => {
    for (const [action, body] of [
      [{ type: 'verify' }, { linkId }],
      [
        { type: 'publish', verificationId: familyId },
        { items: [{ kind: 'report', id: sourceId, digest }] },
      ],
      [{ type: 'revoke', verificationId: familyId }, { scope: 'family' }],
    ] as const) {
      const res = await call(action, {
        body,
        url: 'https://example.test/x?offset=1',
      });
      expect(res.status).toBe(400);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('asks the database for one filtered page and reports totals and guardian capacity', async () => {
    deps.rpc.mockResolvedValue({
      data: [
        {
          ...previewRow('report', 'unavailable'),
          total_items: 250,
          learning_used: 12,
          invoices_used: 3,
        },
      ],
      error: null,
    });
    const res = await call(
      { type: 'preview', verificationId: familyId },
      { url: 'https://example.test/x?kind=report&offset=100&limit=100' }
    );
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_preview_checked',
      {
        p_partner: 'easy',
        p_ws_id: wsId,
        p_verification_id: familyId,
        p_kind: 'report',
        p_include_invoices: true,
        p_include_reports: true,
        p_include_scores: true,
        p_limit: 100,
        p_offset: 100,
      }
    );
    const body = await res.json();
    expect(body.canViewInvoices).toBe(true);
    expect(body.page).toEqual({ limit: 100, offset: 100, total: 250 });
    expect(body.usage).toEqual({
      learning: 12,
      learningMax: 50,
      invoices: 3,
      invoicesMax: 50,
    });
    expect(body.items[0].release_state).toBe('unavailable');
    expect(body.items[0]).not.toHaveProperty('total_items');
    expect(body.items[0]).not.toHaveProperty('learning_used');
  });

  it('excludes invoices in the database query for staff without view_invoices', async () => {
    allow('manage_users', 'view_users_private_info', ...learning);
    deps.rpc.mockResolvedValue({
      data: [
        {
          ...previewRow('report'),
          total_items: 1,
          learning_used: 0,
          invoices_used: 9,
        },
      ],
      error: null,
    });
    const res = await call({ type: 'preview', verificationId: familyId });
    expect(deps.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_include_invoices: false,
      p_include_reports: true,
      p_include_scores: true,
      p_kind: null,
      p_limit: 100,
      p_offset: 0,
    });
    const body = await res.json();
    expect(body.canViewInvoices).toBe(false);
    expect(body.usage.invoices).toBeNull();
    expect(body.page.total).toBe(1);
  });

  it('accepts null SQL invoice usage for staff without view_invoices', async () => {
    allow('manage_users', 'view_users_private_info', ...learning);
    deps.rpc.mockResolvedValue({
      data: [
        {
          ...previewRow('report'),
          total_items: 1,
          learning_used: 2,
          invoices_used: null,
        },
      ],
      error: null,
    });
    const res = await call({ type: 'preview', verificationId: familyId });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.canViewInvoices).toBe(false);
    expect(body.usage).toEqual({
      learning: 2,
      learningMax: 50,
      invoices: null,
      invoicesMax: 50,
    });
  });

  it('preserves family totals on empty and out-of-range slices and rejects malformed null rows', async () => {
    deps.rpc.mockResolvedValueOnce({ data: [], error: null });
    const empty = await call({ type: 'families' });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({
      families: [],
      page: { limit: 50, offset: 0, total: 0 },
    });

    deps.rpc.mockResolvedValueOnce({
      data: [
        {
          link_id: null,
          contact_id: null,
          child_name: null,
          parent_name: null,
          accepted_at: null,
          verification_id: null,
          verified_at: null,
          revoked_at: null,
          active_releases: null,
          hidden_releases: null,
          eligible: null,
          total_families: '50',
        },
      ],
      error: null,
    });
    const outOfRange = await call(
      { type: 'families' },
      { url: 'https://example.test/x?offset=50&limit=50' }
    );
    expect(outOfRange.status).toBe(200);
    expect(await outOfRange.json()).toMatchObject({
      families: [],
      page: { limit: 50, offset: 50, total: 50 },
    });

    deps.rpc.mockResolvedValueOnce({
      data: [
        {
          link_id: null,
          contact_id: null,
          child_name: null,
          parent_name: null,
          accepted_at: null,
          verification_id: null,
          verified_at: null,
          revoked_at: null,
          active_releases: null,
          hidden_releases: null,
          eligible: null,
          total_families: 0,
        },
      ],
      error: null,
    });
    expect((await call({ type: 'families' })).status).toBe(503);
  });

  it('preserves totals, usage, and invoice visibility on empty preview filters and out-of-range slices', async () => {
    const emptyPreviewMeta = (over: Record<string, unknown> = {}) => ({
      kind: null,
      source_id: null,
      title: null,
      grade: null,
      result: null,
      feedback: null,
      invoice_created_at: null,
      amount: null,
      paid_amount: null,
      currency: null,
      digest: null,
      release_id: null,
      release_state: null,
      published_at: null,
      total_items: 0,
      learning_used: 12,
      invoices_used: 3,
      ...over,
    });

    deps.rpc.mockResolvedValueOnce({
      data: [emptyPreviewMeta()],
      error: null,
    });
    const emptyFilter = await call(
      { type: 'preview', verificationId: familyId },
      { url: 'https://example.test/x?kind=report' }
    );
    expect(emptyFilter.status).toBe(200);
    expect(await emptyFilter.json()).toMatchObject({
      items: [],
      page: { limit: 100, offset: 0, total: 0 },
      canViewInvoices: true,
      canViewReports: true,
      canViewScores: true,
      canComment: false,
      usage: {
        learning: 12,
        learningMax: 50,
        invoices: 3,
        invoicesMax: 50,
      },
    });

    deps.rpc.mockResolvedValueOnce({
      data: [
        emptyPreviewMeta({
          total_items: '100',
          learning_used: '50',
          invoices_used: '2',
        }),
      ],
      error: null,
    });
    const outOfRange = await call(
      { type: 'preview', verificationId: familyId },
      { url: 'https://example.test/x?offset=100&limit=100' }
    );
    expect(outOfRange.status).toBe(200);
    expect(await outOfRange.json()).toMatchObject({
      items: [],
      page: { limit: 100, offset: 100, total: 100 },
      canViewInvoices: true,
      canViewReports: true,
      canViewScores: true,
      canComment: false,
      usage: {
        learning: 50,
        learningMax: 50,
        invoices: 2,
        invoicesMax: 50,
      },
    });

    allow('manage_users', 'view_users_private_info', ...learning);
    deps.rpc.mockResolvedValueOnce({
      data: [emptyPreviewMeta({ invoices_used: 9 })],
      error: null,
    });
    const withoutInvoices = await call(
      { type: 'preview', verificationId: familyId },
      { url: 'https://example.test/x?kind=report' }
    );
    expect(withoutInvoices.status).toBe(200);
    expect(await withoutInvoices.json()).toMatchObject({
      items: [],
      page: { limit: 100, offset: 0, total: 0 },
      canViewInvoices: false,
      canViewReports: true,
      canViewScores: true,
      canComment: false,
      usage: {
        learning: 12,
        learningMax: 50,
        invoices: null,
        invoicesMax: 50,
      },
    });
  });

  it('returns 404 when preview receives an empty unprovisioned result or a P0002 missing/revoked error', async () => {
    deps.rpc.mockResolvedValueOnce({ data: [], error: null });
    const unprovisioned = await call({
      type: 'preview',
      verificationId: familyId,
    });
    expect(unprovisioned.status).toBe(404);
    expect(await unprovisioned.json()).toEqual({ error: 'not_found' });

    deps.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0002', message: 'parent_portal_family_unavailable' },
    });
    const revoked = await call({
      type: 'preview',
      verificationId: familyId,
    });
    expect(revoked.status).toBe(404);
    expect(await revoked.json()).toEqual({ error: 'not_found' });
  });

  it.each([
    ['0A000', 403, 'portal_disabled'],
    ['55000', 409, 'family_unavailable'],
    ['54000', 409, 'guardian_limit'],
  ])(
    'maps database code %s to %i %s with a refusal code',
    async (code, status, error) => {
      deps.rpc.mockResolvedValue({ data: null, error: { code } });
      for (const res of [
        await call({ type: 'families' }),
        await call(
          { type: 'publish', verificationId: familyId },
          { body: { items: [{ kind: 'report', id: sourceId, digest }] } }
        ),
      ]) {
        expect(res.status).toBe(status);
        expect(await res.json()).toEqual({ error, code: error });
      }
    }
  );

  it.each(['40001', 'PT409'])(
    'keeps a stale preview a plain 409 without a refusal code (%s)',
    async (code) => {
      deps.rpc.mockResolvedValue({ data: null, error: { code } });
      const res = await call(
        { type: 'publish', verificationId: familyId },
        { body: { items: [{ kind: 'report', id: sourceId, digest }] } }
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'preview_stale' });
    }
  );
});
