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
const releaseId = '7a000000-0000-4000-8000-000000000006';
const sourceId = '7a000000-0000-4000-8000-000000000005';
const digest = 'b'.repeat(64);
const base = ['manage_users', 'view_users_private_info'];
const sendReports = 'send_user_group_report_emails';
const reports = 'view_user_groups_reports';
const scores = 'view_user_groups_scores';
const invoices = 'view_invoices';
const posts = 'view_user_groups_posts';
const attendance = 'check_user_attendance';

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
    deps.rpc.mockResolvedValueOnce({ data: true, error: null });
    await call(revoke, JSON.stringify({ releaseId }));
    await call(revoke, JSON.stringify({ scope: 'family' }));
    expect(deps.rpc.mock.calls).toEqual([
      [
        'staff_parent_portal_within',
        {
          p_actor: staff.id,
          p_partner: 'easy',
          p_ws_id: wsId,
          p_group_ids: null,
          p_verification_id: familyId,
          p_items: [
            { releaseId, allowedKinds: ['attempt', 'metric', 'invoice'] },
          ],
        },
      ],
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
  it('lets managers stop a family but refuses individual items without their kind', async () => {
    allow(...base);
    deps.rpc.mockResolvedValue({ data: null, error: null });
    expect((await call(revoke, JSON.stringify({ releaseId }))).status).toBe(
      404
    );
    expect(
      (await call(revoke, JSON.stringify({ scope: 'family' }))).status
    ).toBe(200);
    expect(deps.rpc.mock.calls.map((c) => c[0])).toEqual([
      'staff_parent_portal_within',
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
      canComment: false,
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

describe('staff parent portal class records', () => {
  const records = {
    type: 'records',
    verificationId: familyId,
    reportId: sourceId,
  } as const;
  const heading = {
    className: 'English A2',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  };
  const saved = {
    ...heading,
    saved: false,
    digest,
    reports: [{ ...heading, id: releaseId, score: '8.5' }],
    records: {
      ...heading,
      attendance: { present: 1, late: 0, absent: 0 },
      lessons: [],
      marks: null,
    },
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('previews records only as far as the staff member may see', async () => {
    allow(...base, reports, posts, sendReports);
    deps.rpc.mockResolvedValue({ data: saved, error: null });
    const res = await call(records);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(saved);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_report_records',
      {
        p_partner: 'easy',
        p_ws_id: wsId,
        p_verification_id: familyId,
        p_actor: staff.id,
        p_report_id: sourceId,
        p_include_scores: false,
        p_include_posts: true,
        p_include_attendance: false,
        p_group_ids: null,
      }
    );
  });

  it('refuses records to staff who cannot see reports', async () => {
    allow(...base, scores);
    expect((await call(records)).status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      [reports, scores, posts, attendance],
      [true, true, true],
    ],
    [
      [reports, posts],
      [false, true, false],
    ],
    [
      [reports, attendance],
      [false, false, true],
    ],
  ])(
    'shares class records only as far as %j allow',
    async (granted, [includeScores, includePosts, includeAttendance]) => {
      allow(...base, sendReports, ...granted);
      deps.rpc.mockResolvedValue({ data: 1, error: null });
      const item = {
        kind: 'report',
        id: sourceId,
        digest,
        recordsDigest: digest,
      };
      const res = await call(publish, JSON.stringify({ items: [item] }));
      expect(res.status).toBe(200);
      expect(deps.rpc.mock.calls[0]?.[1]).toMatchObject({
        p_items: [{ ...item, includeScores, includePosts, includeAttendance }],
      });
    }
  );

  it('refuses a request that chooses its own rights', async () => {
    allow(...base, reports);
    const item = {
      kind: 'report',
      id: sourceId,
      digest,
      recordsDigest: digest,
      includeScores: true,
    };
    const res = await call(publish, JSON.stringify({ items: [item] }));
    expect(res.status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });
});

describe('staff parent portal invoice details', () => {
  const invoice = {
    type: 'invoice',
    verificationId: familyId,
    invoiceId: sourceId,
  } as const;
  const details = {
    reference: sourceId,
    description: 'December tuition',
    issuedAt: '2026-12-01T02:00:00+00:00',
    paidAt: null,
    months: [],
    classes: [],
    lines: [],
    discount: '0',
    rounding: '0',
    center: { name: null, address: null, phone: null },
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('shows staff what the family reads, and nothing unreviewed', async () => {
    allow(...base, 'view_invoices');
    const data = { current: details, digest, shared: null };
    deps.rpc.mockResolvedValueOnce({ data, error: null });
    const res = await call(invoice);
    expect(await res.json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_invoice', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_verification_id: familyId,
      p_invoice_id: sourceId,
    });
    deps.rpc.mockResolvedValueOnce({
      data: { ...data, current: { ...details, note: 'internal' } },
      error: null,
    });
    expect((await call(invoice)).status).toBe(503);
  });

  it('shares the details staff previewed, and only with an invoice', async () => {
    allow(...base, invoices, reports, sendReports);
    deps.rpc.mockResolvedValue({ data: 1, error: null });
    const sent = { id: sourceId, digest, detailsDigest: digest };
    const items = [
      { ...sent, kind: 'invoice' },
      { ...sent, kind: 'report' },
    ];
    expect((await call(publish, JSON.stringify({ items }))).status).toBe(200);
    expect(deps.rpc.mock.calls[0]?.[1].p_items).toEqual([
      { ...sent, kind: 'invoice' },
      { kind: 'report', id: sourceId, digest },
    ]);
  });

  it('refuses invoices to staff who cannot see them', async () => {
    allow(...base, reports, scores);
    expect((await call(invoice)).status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });
});

describe('staff parent portal comments', () => {
  const comment = { type: 'comment', verificationId: familyId } as const;
  const body = { kind: 'attempt', id: sourceId, comment: 'Well read' };
  const edit = 'update_user_groups_scores';

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('saves a comment for the signed-in staff member', async () => {
    allow(...base, scores, edit);
    deps.rpc.mockResolvedValue({ data: 'Well read', error: null });
    const res = await call(comment, JSON.stringify(body));
    expect(await res.json()).toEqual({ comment: 'Well read' });
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_comment', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_verification_id: familyId,
      p_actor: staff.id,
      p_kind: 'attempt',
      p_source_id: sourceId,
      p_comment: 'Well read',
    });
  });

  it.each([
    ['score editing', [scores], body, 403],
    ['score viewing', [reports, edit], body, 403],
    ['a test or mark', [scores, edit], { ...body, kind: 'report' }, 400],
    [
      'a short comment',
      [scores, edit],
      { ...body, comment: 'x'.repeat(2001) },
      400,
    ],
    ['no extra fields', [scores, edit], { ...body, actor: staff.id }, 400],
    ['score editing to share', [scores], { ...body, action: 'share' }, 403],
    [
      'the text that is shared',
      [scores, edit],
      { ...body, comment: '', action: 'share' },
      400,
    ],
  ])('requires %s', async (_name, granted, payload, status) => {
    allow(...base, ...granted);
    expect((await call(comment, JSON.stringify(payload))).status).toBe(status);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...body, action: 'share' }, 'Well read'],
    [{ kind: 'attempt', id: sourceId, action: 'stop_sharing' }, null],
  ])('changes what one parent reads for %j', async (payload, shared) => {
    allow(...base, scores, edit);
    deps.rpc.mockResolvedValue({ data: shared, error: null });
    const res = await call(comment, JSON.stringify(payload));
    expect(await res.json()).toEqual({ comment: shared });
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_share_comment', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_verification_id: familyId,
      p_actor: staff.id,
      p_kind: 'attempt',
      p_source_id: sourceId,
      p_comment: shared,
    });
  });

  it('tells staff what the family reads beside each shared item', async () => {
    allow(...base, scores, invoices);
    const invoiceRelease = '7a000000-0000-4000-8000-000000000007';
    deps.rpc.mockResolvedValueOnce({
      data: [
        { ...row('attempt'), release_id: releaseId, feedback: 'Edited' },
        { ...row('invoice'), release_id: invoiceRelease },
        row('metric'),
      ],
      error: null,
    });
    deps.rpc.mockResolvedValueOnce({
      data: {
        [releaseId]: { comment: 'Well read' },
        [invoiceRelease]: { details: 'edited' },
      },
      error: null,
    });
    const { items } = await (await call(preview)).json();
    expect(items).toMatchObject([
      {
        feedback: 'Edited',
        shared_comment: 'Well read',
        shared_details: null,
      },
      { shared_comment: null, shared_details: 'edited' },
      { shared_comment: null, shared_details: null },
    ]);
    expect(deps.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_shared_copies',
      {
        p_partner: 'easy',
        p_ws_id: wsId,
        p_verification_id: familyId,
        p_include_scores: true,
        p_include_invoices: true,
      }
    );
  });
});

describe('staff parent portal own family', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(...base, reports, sendReports);
  });

  const refuse = (message?: string) =>
    deps.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message },
    });
  const item = { kind: 'report', id: sourceId, digest };

  it('tells staff when the family they act on is their own', async () => {
    refuse('parent_portal_self_verification');
    const verified = await call(
      { type: 'verify' },
      JSON.stringify({ linkId: familyId })
    );
    refuse('parent_portal_self_publication');
    const published = await call(publish, JSON.stringify({ items: [item] }));
    for (const res of [verified, published]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: 'own_family',
        code: 'own_family',
      });
    }
  });

  it('keeps any other database refusal generic', async () => {
    refuse('permission denied for table synthetic');
    const res = await call(publish, JSON.stringify({ items: [item] }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
  });
});

it('keeps expanded reads, comments and attachments off on the server', async () => {
  extras.CONTACTS_EDUCATION_EXTRAS = false;
  try {
    allow(
      'manage_users',
      'view_users_private_info',
      'view_user_groups_scores',
      'view_user_groups_reports',
      'view_invoices',
      'update_user_groups_scores'
    );
    deps.rpc.mockClear();
    expect(
      (await call({ type: 'comment', verificationId: familyId }, '{}')).status
    ).toBe(404);
    expect(
      (
        await call({
          type: 'records',
          verificationId: familyId,
          reportId: sourceId,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await call({
          type: 'invoice',
          verificationId: familyId,
          invoiceId: sourceId,
        })
      ).status
    ).toBe(404);
    for (const item of [
      { kind: 'report', recordsDigest: digest },
      { kind: 'invoice', detailsDigest: digest },
    ]) {
      expect(
        (
          await call(
            publish,
            JSON.stringify({ items: [{ ...item, id: sourceId, digest }] })
          )
        ).status
      ).toBe(404);
    }
    expect(deps.rpc).not.toHaveBeenCalled();
  } finally {
    extras.CONTACTS_EDUCATION_EXTRAS = true;
  }
});

it('refuses publication while the checked database function is unavailable', async () => {
  allow('manage_users', 'view_users_private_info', reports, sendReports);
  const body = JSON.stringify({
    items: [{ id: sourceId, kind: 'report', digest }],
  });
  deps.rpc.mockReset().mockResolvedValueOnce({ error: { code: 'PGRST202' } });
  const pending = await call(publish, body);
  expect(pending.status).toBe(503);
  expect(await pending.json()).toEqual({ error: 'unavailable' });
  expect(deps.rpc.mock.calls.map(([name]) => name)).toEqual([
    'staff_parent_portal_publish_checked',
  ]);
  deps.rpc.mockReset().mockResolvedValueOnce({ error: { code: '40001' } });
  expect((await call(publish, body)).status).toBe(409);
  expect(deps.rpc).toHaveBeenCalledTimes(1);
});
