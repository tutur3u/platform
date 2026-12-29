import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffClasses, type StaffClassAction } from './staff-classes';

const deps = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  groups: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/users-core/routes/users/reports/group-read-access', () => ({
  getPortalTeacherGroupIds: deps.groups,
}));
const gate = vi.hoisted(() => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => gate);
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: deps.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('tests must inject the rpc');
  }),
}));

// Synthetic identifiers only.
const uuid = (n: number) =>
  `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const wsId = uuid(1);
const staff = { id: uuid(2), email: null };
const classId = uuid(3);
const digest = 'a'.repeat(64);
const base = { p_partner: 'easy', p_ws_id: wsId };
const item = (kind: string, n = 9) => ({
  kind,
  id: uuid(n),
  digest,
  expectedVersion: null,
});

const required = ['manage_users', 'view_users_private_info'];
const kinds = [
  'view_user_groups_reports',
  'view_user_groups_scores',
  'view_invoices',
];
const allow = (...granted: string[]) =>
  deps.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });

const call = (action: StaffClassAction, body?: unknown, query = '') =>
  handleStaffClasses(
    new Request(`https://example.test/x${query}`, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    staff,
    'route-ws',
    action,
    async () => deps.rpc
  );

const listed = (over: Record<string, unknown> = {}) => ({
  kind: 'report',
  source_id: uuid(9),
  title: 'December',
  grade: '8',
  amount: null,
  paid_amount: null,
  currency: null,
  digest,
  release_id: null,
  expectedVersion: null,
  release_state: 'unpublished',
  published_at: null,
  invoice_created_at: null,
  result: 'Finished unit 5.',
  feedback: 'Read every day.',
  shared_comment: null,
  shared_details: null,
  month: '2026-12',
  day: null,
  older: false,
  homework: false,
  seen: false,
  ...over,
});
const family = (items: unknown[]) => ({
  contactId: uuid(4),
  childName: 'Sam',
  linkId: uuid(5),
  parentId: uuid(6),
  parentName: 'Alex',
  verificationId: uuid(7),
  revoked: false,
  eligible: true,
  learningUsed: null,
  invoicesUsed: 0,
  items,
  pending: [],
});

describe('the parent portal by class', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(...required, ...kinds, 'send_user_group_report_emails');
  });

  it.each([
    [{ type: 'classes' }, undefined],
    [{ type: 'class', classId }, undefined],
    [
      { type: 'publish' },
      {
        details: true,
        families: [{ verificationId: uuid(7), items: [item('report')] }],
      },
    ],
  ] as [StaffClassAction, unknown][])(
    '%o needs the portal permissions and one kind of item',
    async (action, body) => {
      for (const granted of [
        [required[0], ...kinds],
        [required[1], ...kinds],
        required,
      ]) {
        allow(...(granted as string[]));
        expect((await call(action, body)).status).toBe(403);
      }
      deps.getPermissions.mockResolvedValue(null);
      expect((await call(action, body)).status).toBe(404);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  );

  it('lists classes and refuses query parameters', async () => {
    const data = {
      classes: [
        { id: classId, name: 'Math', published: true, students: 3, linked: 2 },
      ],
      unclassed: 1,
    };
    deps.rpc.mockResolvedValue({ data, error: null });
    expect(await (await call({ type: 'classes' })).json()).toEqual(data);
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_scoped_classes',
      { ...base, p_actor: staff.id }
    );
    expect((await call({ type: 'classes' }, undefined, '?ws=x')).status).toBe(
      400
    );
  });

  it('lists a class with only the kinds staff can see', async () => {
    allow(...required, 'view_invoices');
    deps.rpc.mockResolvedValue({
      data: { families: [family([listed(), listed({ kind: 'invoice' })])] },
      error: null,
    });
    const body = await (await call({ type: 'class', classId })).json();
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_class', {
      ...base,
      p_group_id: classId,
      p_include_invoices: true,
      p_include_reports: false,
      p_include_scores: false,
      p_include_posts: false,
      p_include_attendance: false,
      p_include_daily: false,
      p_actor: staff.id,
      p_group_ids: null,
    });
    expect(body.families[0].items).toHaveLength(1);
    expect(body).toMatchObject({
      canViewInvoices: true,
      canViewReports: false,
      canComment: false,
      listLimit: 50,
    });
  });

  it('reads a seeded parent account whose ID has no UUID version', async () => {
    const parentId = '00000000-0000-0000-0000-000000000005';
    deps.rpc.mockResolvedValue({
      data: { families: [{ ...family([listed()]), parentId }] },
      error: null,
    });
    const response = await call({ type: 'class', classId });
    expect(response.status).toBe(200);
    expect((await response.json()).families[0].parentId).toBe(parentId);
  });

  it('reads the families outside every class, and no made-up class', async () => {
    deps.rpc.mockResolvedValue({ data: { families: [] }, error: null });
    await call({ type: 'class', classId: 'none' });
    expect(deps.rpc.mock.calls[0]?.[1].p_group_id).toBeNull();
    expect((await call({ type: 'class', classId: 'all' })).status).toBe(404);
    expect(deps.rpc).toHaveBeenCalledTimes(1);
  });

  it('answers for each family, so one refusal holds back no other', async () => {
    const answers: Record<string, unknown> = {
      [uuid(10)]: { data: { published: 2, added: [] }, error: null },
      [uuid(11)]: { data: null, error: { code: '40001' } },
      [uuid(12)]: { data: null, error: { code: '54000' } },
      [uuid(13)]: { data: null, error: { code: 'XX000' } },
    };
    deps.rpc.mockImplementation(async (_fn, args) => {
      return answers[args.p_verification_id];
    });
    const families = Object.keys(answers).map((verificationId) => ({
      verificationId,
      items: [
        item('report'),
        { ...item('invoice', 8), attachmentDigest: 'b'.repeat(64) },
      ],
    }));
    const response = await call(
      { type: 'publish' },
      { details: true, families }
    );
    expect(await response.json()).toEqual({
      results: [
        { verificationId: uuid(10), published: 2, added: [] },
        { verificationId: uuid(11), error: 'preview_stale' },
        { verificationId: uuid(12), error: 'guardian_limit' },
        { verificationId: uuid(13), error: 'unavailable' },
      ],
    });
    expect(deps.rpc).toHaveBeenCalledWith(
      'staff_parent_portal_publish_with_details',
      {
        ...base,
        p_verification_id: uuid(10),
        p_actor: staff.id,
        p_items: families[0]?.items,
        p_include_scores: false,
        p_include_posts: false,
        p_include_attendance: false,
      }
    );
  });

  it('publishes without details when they are switched off', async () => {
    deps.rpc.mockResolvedValue({
      data: { published: 1, added: [] },
      error: null,
    });
    await call(
      { type: 'publish' },
      {
        details: false,
        families: [{ verificationId: uuid(10), items: [item('metric')] }],
      }
    );
    expect(deps.rpc.mock.calls[0]?.[0]).toBe(
      'staff_parent_portal_publish_with_details'
    );
  });

  it('does not let a manager send a report with view alone', async () => {
    allow(...required, 'view_user_groups_reports');
    const response = await call(
      { type: 'publish' },
      {
        details: true,
        families: [{ verificationId: uuid(10), items: [item('report')] }],
      }
    );
    expect(response.status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('refuses a kind staff cannot see before anything is published', async () => {
    allow(...required, 'view_user_groups_reports');
    const response = await call(
      { type: 'publish' },
      {
        details: true,
        families: [
          { verificationId: uuid(10), items: [item('report')] },
          { verificationId: uuid(11), items: [item('invoice')] },
        ],
      }
    );
    expect(response.status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['no family', { details: true, families: [] }],
    [
      'the same family twice',
      {
        details: true,
        families: [1, 2].map(() => ({
          verificationId: uuid(10),
          items: [item('report')],
        })),
      },
    ],
    [
      'too many families',
      {
        details: true,
        families: Array.from({ length: 26 }, (_, n) => ({
          verificationId: uuid(100 + n),
          items: [item('report')],
        })),
      },
    ],
    [
      'an actor from the request',
      {
        details: true,
        actor: uuid(6),
        families: [{ verificationId: uuid(10), items: [item('report')] }],
      },
    ],
  ])('refuses %s', async (_, body) => {
    expect((await call({ type: 'publish' }, body)).status).toBe(400);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('counts every unconfirmed undo after a successful access check', async () => {
    allow(...required, ...kinds, 'send_user_group_report_emails');
    deps.rpc.mockImplementation(async (fn, args) => ({
      data: fn === 'staff_parent_portal_within' ? true : null,
      error:
        args.p_release_id === uuid(21)
          ? { code: 'P0002' }
          : args.p_release_id === uuid(22)
            ? { code: 'XX000' }
            : null,
    }));
    const releases = [20, 21, 22].map((n) => ({
      verificationId: uuid(10),
      releaseId: uuid(n),
      version: uuid(35),
    }));
    const response = await call({ type: 'withdraw' }, { releases });
    expect(await response.json()).toEqual({ failed: 2 });
    expect(deps.rpc).toHaveBeenCalledWith('staff_parent_portal_undo_release', {
      ...base,
      p_verification_id: uuid(10),
      p_release_id: uuid(20),
      p_version: uuid(35),
      p_actor: staff.id,
    });
    expect(
      (await call({ type: 'withdraw' }, { releases: releases.slice(2) })).status
    ).toBe(403);
  });

  describe('for staff who send reports but do not manage parents', () => {
    const own = classId;
    beforeEach(() => {
      allow('send_user_group_report_emails', ...kinds);
      deps.groups.mockResolvedValue([own]);
    });

    it('lists only their own classes', async () => {
      const group = { published: true, students: 3, linked: 2 };
      deps.rpc.mockResolvedValue({
        data: {
          classes: [
            { id: own, name: 'Math', ...group },
            { id: uuid(30), name: 'Art', ...group },
          ],
          unclassed: 4,
        },
        error: null,
      });
      expect(await (await call({ type: 'classes' })).json()).toEqual({
        classes: [{ id: own, name: 'Math', ...group }],
        unclassed: 0,
      });
    });

    it('opens no other class, nor invoices, posts or parent names', async () => {
      for (const other of [uuid(30), 'none']) {
        const answer = await call({ type: 'class', classId: other });
        expect(answer.status).toBe(404);
      }
      expect(deps.rpc).not.toHaveBeenCalled();
      deps.rpc.mockResolvedValue({
        data: { families: [family([])] },
        error: null,
      });
      const body = await (await call({ type: 'class', classId: own })).json();
      expect(deps.rpc.mock.calls[0]?.[1]).toMatchObject({
        p_include_invoices: false,
        p_include_reports: true,
        p_include_scores: true,
        p_include_daily: false,
        p_group_ids: [own],
      });
      expect(body).toMatchObject({ canViewDaily: false });
      expect(body.families[0].parentName).toBeNull();
    });

    it('sends and withdraws nothing of another class', async () => {
      deps.rpc.mockImplementation(async (fn, args) =>
        fn === 'staff_parent_portal_within'
          ? { data: args.p_verification_id === uuid(10), error: null }
          : { data: { published: 1, added: [] }, error: null }
      );
      const sent = await call(
        { type: 'publish' },
        {
          details: true,
          families: [10, 11].map((n) => ({
            verificationId: uuid(n),
            items: [item('report')],
          })),
        }
      );
      expect(await sent.json()).toEqual({
        results: [
          { verificationId: uuid(10), published: 1, added: [] },
          { verificationId: uuid(11), error: 'not_found' },
        ],
      });
      const taken = await call(
        { type: 'withdraw' },
        {
          releases: [
            {
              verificationId: uuid(11),
              releaseId: uuid(20),
              version: uuid(21),
            },
          ],
        }
      );
      expect(taken.status).toBe(403);
      expect(deps.rpc.mock.calls.map(([fn]) => fn)).not.toContain(
        'staff_parent_portal_undo_release'
      );
    });

    it('sends nothing at all without a class', async () => {
      deps.groups.mockResolvedValue([]);
      const sent = await call(
        { type: 'publish' },
        {
          details: true,
          families: [{ verificationId: uuid(10), items: [item('report')] }],
        }
      );
      expect((await sent.json()).results[0].error).toBe('not_found');
      expect(deps.rpc).not.toHaveBeenCalled();
    });
  });
});

it('refuses access before any database call when disabled', async () => {
  gate.CONTACTS_EDUCATION_EXTRAS = false;
  try {
    deps.rpc.mockClear();
    expect((await call({ type: 'classes' })).status).toBe(404);
    expect(deps.rpc).not.toHaveBeenCalled();
  } finally {
    gate.CONTACTS_EDUCATION_EXTRAS = true;
  }
});
