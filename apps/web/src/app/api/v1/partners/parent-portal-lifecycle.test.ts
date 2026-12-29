// @vitest-environment node
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStaffParentPortal } from '../workspaces/[wsId]/parent-portal/staff-parent-portal';
import { GET as getParentChild } from './easy/parent/children/[childId]/route';
import { GET as listParentChildren } from './easy/parent/children/route';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  session: vi.fn(),
  mfa: vi.fn(),
  claims: vi.fn(),
  schema: vi.fn(),
  rpc: vi.fn(),
  suspension: vi.fn(),
  challenge: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: { getClaims: mocks.claims },
  }),
  createAdminClient: vi.fn(async () => ({ schema: mocks.schema })),
}));
vi.mock('@tuturuuu/utils/required-mfa-supabase-session', () => ({
  resolveVerifiedSupabaseMfa: mocks.mfa,
}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.session,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => 'unknown',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: mocks.suspension,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@/lib/abuse-risk', () => ({
  resolveWebAbuseDecision: async () => ({}),
  enforceAdaptiveStepUpChallenge: mocks.challenge,
  getAdaptiveRateLimitConfig: () => ({ config: {} }),
  recordResponseAbuseSignal: vi.fn(),
}));

// Synthetic identifiers only.
const wsId = '8a000000-0000-4000-8000-000000000001';
const staffUser = { id: '8a000000-0000-4000-8000-000000000002', email: null };
const parentId = '8a000000-0000-4000-8000-000000000003';
const linkIdA = '8a000000-0000-4000-8000-000000000011';
const linkIdB = '8a000000-0000-4000-8000-000000000012';
const contactIdA = '8a000000-0000-4000-8000-000000000021';
const contactIdB = '8a000000-0000-4000-8000-000000000022';
const verificationIdA = '8a000000-0000-4000-8000-000000000031';
const verificationIdB = '8a000000-0000-4000-8000-000000000032';
const metricId = '8a000000-0000-4000-8000-000000000041';
const invoiceId = '8a000000-0000-4000-8000-000000000042';
const reportId = '8a000000-0000-4000-8000-000000000043';
const ts = '2026-12-13T08:00:00+00:00';

function sha256Json(values: unknown[]) {
  return createHash('sha256')
    .update(JSON.stringify(values), 'utf8')
    .digest('hex');
}

type ReleaseRow = {
  id: string;
  verificationId: string;
  kind: 'report' | 'attempt' | 'metric' | 'invoice';
  sourceId: string;
  digest: string;
  version: number;
  publishedAt: string;
  revokedAt: string | null;
};

function createSyntheticPortalStore() {
  let seq = 100;
  const families = new Map<
    string,
    {
      linkId: string;
      contactId: string;
      childName: string;
      parentId: string;
      verificationId: string | null;
      verifiedAt: string | null;
      revokedAt: string | null;
    }
  >([
    [
      linkIdA,
      {
        linkId: linkIdA,
        contactId: contactIdA,
        childName: 'Đan',
        parentId,
        verificationId: null,
        verifiedAt: null,
        revokedAt: null,
      },
    ],
    [
      linkIdB,
      {
        linkId: linkIdB,
        contactId: contactIdB,
        childName: 'Anh',
        parentId,
        verificationId: null,
        verifiedAt: null,
        revokedAt: null,
      },
    ],
  ]);

  const sources = {
    metric: { title: 'Reading mark', grade: '7' },
    invoice: { amount: '150000', paidAmount: '50000', currency: 'VND' },
    report: {
      title: 'December Report',
      result: 'Great progress',
      grade: '9',
      feedback: 'Well done',
      revision: 1,
    },
  };

  const releases: ReleaseRow[] = [];

  function currentPreview(verificationId: string) {
    const fam = [...families.values()].find(
      (f) => f.verificationId === verificationId && !f.revokedAt
    );
    if (!fam) return null;
    if (fam.linkId !== linkIdA) return [];

    const items = [
      {
        kind: 'metric' as const,
        source_id: metricId,
        title: sources.metric.title,
        grade: sources.metric.grade,
        amount: null,
        paid_amount: null,
        currency: null,
        digest: sha256Json([sources.metric.title, sources.metric.grade]),
      },
      {
        kind: 'invoice' as const,
        source_id: invoiceId,
        title: null,
        grade: null,
        amount: sources.invoice.amount,
        paid_amount: sources.invoice.paidAmount,
        currency: sources.invoice.currency,
        digest: sha256Json([
          sources.invoice.amount,
          sources.invoice.paidAmount,
          sources.invoice.currency,
        ]),
      },
      {
        kind: 'report' as const,
        source_id: reportId,
        title: sources.report.title,
        grade: sources.report.grade,
        amount: null,
        paid_amount: null,
        currency: null,
        digest: createHash('sha256')
          .update(String(sources.report.revision), 'utf8')
          .digest('hex'),
      },
    ];

    return items.map((item) => {
      const rel = releases.find(
        (r) =>
          r.verificationId === verificationId &&
          r.kind === item.kind &&
          r.sourceId === item.source_id
      );
      const release_state = !rel
        ? 'unpublished'
        : rel.revokedAt
          ? 'revoked'
          : rel.digest !== item.digest
            ? 'changed'
            : 'published';
      return {
        ...item,
        sourceDigest: item.digest,
        digest: sha256Json([item.digest, fam.verifiedAt, rel?.version ?? null]),
        result: item.kind === 'report' ? sources.report.result : null,
        feedback: item.kind === 'report' ? sources.report.feedback : null,
        invoice_created_at:
          item.kind === 'invoice' ? '2026-12-01T00:00:00Z' : null,
        release_id: rel?.id ?? null,
        release_state,
        published_at: rel?.publishedAt ?? null,
      };
    });
  }

  async function rpc(fn: string, args: Record<string, unknown>) {
    if (args.p_partner !== 'easy') {
      return { data: null, error: { code: 'P0002' } };
    }
    switch (fn) {
      case 'staff_parent_portal_families': {
        return {
          data: [...families.values()].map((f) => ({
            link_id: f.linkId,
            contact_id: f.contactId,
            child_name: f.childName,
            parent_name: 'Parent Two',
            accepted_at: ts,
            verification_id: f.verificationId,
            verified_at: f.verifiedAt,
            revoked_at: f.revokedAt,
            active_releases: releases.filter(
              (r) => r.verificationId === f.verificationId && !r.revokedAt
            ).length,
          })),
          error: null,
        };
      }
      case 'staff_parent_portal_verify': {
        const fam = families.get(String(args.p_link_id));
        if (!fam) return { data: null, error: { code: 'P0002' } };
        if (fam.verificationId && !fam.revokedAt) {
          return { data: null, error: { code: '23505' } };
        }
        fam.verificationId =
          fam.linkId === linkIdA ? verificationIdA : verificationIdB;
        fam.verifiedAt = new Date(Date.parse(ts) + ++seq).toISOString();
        fam.revokedAt = null;
        return { data: fam.verificationId, error: null };
      }
      case 'staff_parent_portal_preview_details':
      case 'staff_parent_portal_preview_checked': {
        const items = currentPreview(String(args.p_verification_id));
        if (!items) return { data: null, error: { code: 'P0002' } };
        return {
          data: items.map(({ sourceDigest: _sourceDigest, ...item }) => item),
          error: null,
        };
      }
      case 'staff_parent_portal_publish':
      case 'staff_parent_portal_publish_checked': {
        const vid = String(args.p_verification_id);
        const items = currentPreview(vid);
        if (!items) return { data: null, error: { code: 'P0002' } };
        const reqItems = args.p_items as Array<{
          kind: ReleaseRow['kind'];
          id: string;
          digest: string;
        }>;
        const staged: Array<{
          kind: ReleaseRow['kind'];
          id: string;
          digest: string;
        }> = [];
        for (const req of reqItems) {
          const src = items.find(
            (i) => i.kind === req.kind && i.source_id === req.id
          );
          if (!src) return { data: null, error: { code: 'P0002' } };
          if (src.digest !== req.digest) {
            return { data: null, error: { code: '40001' } };
          }
          if (src.release_state !== 'published') {
            staged.push({ ...req, digest: src.sourceDigest });
          }
        }
        for (const req of staged) {
          const existing = releases.find(
            (r) =>
              r.verificationId === vid &&
              r.kind === req.kind &&
              r.sourceId === req.id
          );
          if (existing) {
            existing.version = ++seq;
            existing.digest = req.digest;
            existing.publishedAt = ts;
            existing.revokedAt = null;
          } else {
            seq += 1;
            releases.push({
              id: `8a000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
              verificationId: vid,
              version: seq,
              kind: req.kind,
              sourceId: req.id,
              digest: req.digest,
              publishedAt: ts,
              revokedAt: null,
            });
          }
        }
        return { data: staged.length, error: null };
      }
      case 'staff_parent_portal_within': {
        const items = args.p_items as {
          releaseId: string;
          allowedKinds: string[];
        }[];
        return {
          data:
            items.length > 0 &&
            items.every((item) =>
              releases.some(
                (r) =>
                  r.id === item.releaseId &&
                  r.verificationId === args.p_verification_id &&
                  !r.revokedAt &&
                  item.allowedKinds.includes(r.kind)
              )
            ),
          error: null,
        };
      }
      case 'staff_parent_portal_revoke_release': {
        const rel = releases.find(
          (r) =>
            r.id === args.p_release_id &&
            r.verificationId === args.p_verification_id &&
            !r.revokedAt
        );
        if (!rel) return { data: null, error: { code: 'P0002' } };
        rel.version = ++seq;
        rel.revokedAt = ts;
        return { data: null, error: null };
      }
      case 'staff_parent_portal_revoke_family': {
        const fam = [...families.values()].find(
          (f) => f.verificationId === args.p_verification_id && !f.revokedAt
        );
        if (!fam) return { data: null, error: { code: 'P0002' } };
        fam.revokedAt = ts;
        for (const rel of releases) {
          if (rel.verificationId === fam.verificationId && !rel.revokedAt) {
            rel.version = ++seq;
            rel.revokedAt = ts;
          }
        }
        return { data: null, error: null };
      }
      case 'read_partner_parent_portal': {
        const active = [...families.values()].filter(
          (f) =>
            f.parentId === args.p_parent_id &&
            f.verificationId !== null &&
            !f.revokedAt
        );
        if (!args.p_child_id) {
          return {
            data: {
              children: active.map((f) => ({
                id: f.verificationId,
                name: f.childName,
              })),
            },
            error: null,
          };
        }
        const fam = active.find((f) => f.verificationId === args.p_child_id);
        if (!fam) return { data: { child: null }, error: null };
        const preview = currentPreview(fam.verificationId as string) ?? [];
        const live = preview.filter((p) => p.release_state === 'published');
        const results = live
          .filter((p) => p.kind !== 'invoice')
          .map((p) => ({
            id: p.release_id,
            title: p.title,
            result: p.kind === 'report' ? sources.report.result : null,
            grade: p.grade,
            feedback: p.kind === 'report' ? sources.report.feedback : null,
            publishedAt: p.published_at,
          }));
        const invoices = live
          .filter((p) => p.kind === 'invoice')
          .map((p) => ({
            id: p.release_id,
            amount: p.amount,
            paidAmount: p.paid_amount,
            currency: p.currency,
            publishedAt: p.published_at,
          }));
        return {
          data: {
            child: { id: fam.verificationId, name: fam.childName },
            results,
            invoices,
          },
          error: null,
        };
      }
      case 'staff_parent_portal_shared_copies':
        return { data: {}, error: null };
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  }

  return { rpc, sources };
}

function staffCall(
  action: Parameters<typeof handleStaffParentPortal>[3],
  rpc: ReturnType<typeof createSyntheticPortalStore>['rpc'],
  body?: unknown
) {
  const request = new Request('https://example.test/staff', {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleStaffParentPortal(
    request,
    staffUser,
    wsId,
    action,
    async () => rpc
  );
}

function parentRequest(suffix = '') {
  return new NextRequest(
    `https://example.test/api/v1/partners/easy/parent/children${suffix}`,
    { headers: { authorization: 'Bearer test-session' } }
  );
}

describe('EASY staff + parent combined HTTP lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPermissions.mockResolvedValue({
      wsId,
      containsPermission: (p: string) =>
        [
          'manage_users',
          'view_users_private_info',
          'view_invoices',
          'view_user_groups_reports',
          'send_user_group_report_emails',
          'view_user_groups_scores',
        ].includes(p),
    });
    mocks.challenge.mockResolvedValue(null);
    mocks.claims.mockResolvedValue({
      data: {
        claims: {
          sub: parentId,
          session_id: 'synthetic',
          role: 'authenticated',
          aal: 'aal1',
        },
      },
      error: null,
    });
    mocks.mfa.mockResolvedValue({
      status: 'allowed',
      userId: parentId,
      proof: null,
    });
    mocks.session.mockResolvedValue({
      user: { id: parentId },
      authError: null,
    });
    mocks.suspension.mockResolvedValue({ suspended: false });
  });

  it('enforces verify, selective publish, parent readback, change-hide, republish, withdraw, and revoke across both APIs', async () => {
    const store = createSyntheticPortalStore();
    mocks.schema.mockReturnValue({ rpc: store.rpc });

    // Before verification, parent sees no children.
    const emptyList = await listParentChildren(parentRequest());
    expect(emptyList.status).toBe(200);
    expect(await emptyList.json()).toEqual({ children: [] });

    // Verify both children; parent list sorts in Vietnamese order (Anh before Đan).
    expect(
      (await staffCall({ type: 'verify' }, store.rpc, { linkId: linkIdA }))
        .status
    ).toBe(201);
    expect(
      (await staffCall({ type: 'verify' }, store.rpc, { linkId: linkIdB }))
        .status
    ).toBe(201);

    const listed = await listParentChildren(parentRequest());
    expect(await listed.json()).toEqual({
      children: [
        { id: verificationIdB, name: 'Anh' },
        { id: verificationIdA, name: 'Đan' },
      ],
    });

    // Verification alone discloses zero items.
    const initialDetail = await getParentChild(
      parentRequest(`/${verificationIdA}`),
      { params: Promise.resolve({ childId: verificationIdA }) }
    );
    expect(await initialDetail.json()).toEqual({
      child: { id: verificationIdA, name: 'Đan' },
      results: [],
      invoices: [],
    });

    // Staff preview and selectively publish metric + invoice only (report stays unpublished).
    const preview1 = await (
      await staffCall(
        { type: 'preview', verificationId: verificationIdA },
        store.rpc
      )
    ).json();
    const metricPrev = preview1.items.find(
      (i: { kind: string }) => i.kind === 'metric'
    );
    const invoicePrev = preview1.items.find(
      (i: { kind: string }) => i.kind === 'invoice'
    );
    expect(metricPrev).toMatchObject({
      release_state: 'unpublished',
      result: null,
      feedback: null,
      invoice_created_at: null,
    });
    expect(invoicePrev).toMatchObject({
      release_state: 'unpublished',
      result: null,
      feedback: null,
      invoice_created_at: '2026-12-01T00:00:00Z',
    });
    expect(preview1.items).toContainEqual(
      expect.objectContaining({
        kind: 'report',
        source_id: reportId,
        result: 'Great progress',
        feedback: 'Well done',
        invoice_created_at: null,
        release_state: 'unpublished',
      })
    );

    const pub1 = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      {
        items: [
          { kind: 'metric', id: metricId, digest: metricPrev.digest },
          { kind: 'invoice', id: invoiceId, digest: invoicePrev.digest },
        ],
      }
    );
    expect(pub1.status).toBe(200);
    expect(await pub1.json()).toEqual({ published: 2 });

    // Parent reads back exact published metric & invoice; unselected report remains hidden.
    const afterPub = await (
      await getParentChild(parentRequest(`/${verificationIdA}`), {
        params: Promise.resolve({ childId: verificationIdA }),
      })
    ).json();
    expect(afterPub.results).toHaveLength(1);
    expect(afterPub.results[0]).toMatchObject({
      title: 'Reading mark',
      grade: '7',
    });
    expect(afterPub.invoices).toHaveLength(1);
    expect(afterPub.invoices[0]).toMatchObject({
      amount: '150000',
      paidAmount: '50000',
      currency: 'VND',
    });

    // Mark and payment change: parent immediately stops seeing stale values; stale publish returns 409.
    store.sources.metric.grade = '9.5';
    store.sources.invoice.paidAmount = '150000';

    const hiddenAfterChange = await (
      await getParentChild(parentRequest(`/${verificationIdA}`), {
        params: Promise.resolve({ childId: verificationIdA }),
      })
    ).json();
    expect(hiddenAfterChange.results).toEqual([]);
    expect(hiddenAfterChange.invoices).toEqual([]);

    const staleAttempt = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      {
        items: [{ kind: 'invoice', id: invoiceId, digest: invoicePrev.digest }],
      }
    );
    expect(staleAttempt.status).toBe(409);
    expect(await staleAttempt.json()).toEqual({ error: 'preview_stale' });

    // Staff preview fresh digests and republish changed mark + payment.
    const preview2 = await (
      await staffCall(
        { type: 'preview', verificationId: verificationIdA },
        store.rpc
      )
    ).json();
    const metricChanged = preview2.items.find(
      (i: { kind: string }) => i.kind === 'metric'
    );
    const invoiceChanged = preview2.items.find(
      (i: { kind: string }) => i.kind === 'invoice'
    );
    expect(metricChanged.release_state).toBe('changed');
    expect(invoiceChanged.release_state).toBe('changed');

    const repub = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      {
        items: [
          { kind: 'metric', id: metricId, digest: metricChanged.digest },
          { kind: 'invoice', id: invoiceId, digest: invoiceChanged.digest },
        ],
      }
    );
    expect(repub.status).toBe(200);
    expect(await repub.json()).toEqual({ published: 2 });

    const afterRepub = await (
      await getParentChild(parentRequest(`/${verificationIdA}`), {
        params: Promise.resolve({ childId: verificationIdA }),
      })
    ).json();
    expect(afterRepub.results[0]).toMatchObject({ grade: '9.5' });
    expect(afterRepub.invoices[0]).toMatchObject({ paidAmount: '150000' });

    // Single withdraw removes invoice while keeping metric visible.
    const withdraw = await staffCall(
      { type: 'revoke', verificationId: verificationIdA },
      store.rpc,
      { releaseId: invoiceChanged.release_id }
    );
    expect(withdraw.status).toBe(200);
    // Same invoice, same amount. Only the release version changed.
    const lostReplyRetry = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      {
        items: [
          { kind: 'invoice', id: invoiceId, digest: invoiceChanged.digest },
        ],
      }
    );
    expect(lostReplyRetry.status).toBe(409);
    expect(await lostReplyRetry.json()).toEqual({ error: 'preview_stale' });
    const missing = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      { items: [{ kind: 'invoice', id: invoiceId }] }
    );
    expect(missing.status).toBe(400);
    const afterWithdraw = await (
      await getParentChild(parentRequest(`/${verificationIdA}`), {
        params: Promise.resolve({ childId: verificationIdA }),
      })
    ).json();
    expect(afterWithdraw.results).toHaveLength(1);
    expect(afterWithdraw.invoices).toEqual([]);

    // Family revoke removes child A from parent list (child B remains) and returns 404 for child A detail.
    const revokeFam = await staffCall(
      { type: 'revoke', verificationId: verificationIdA },
      store.rpc,
      { scope: 'family' }
    );
    expect(revokeFam.status).toBe(200);
    const detailRevoked = await getParentChild(
      parentRequest(`/${verificationIdA}`),
      { params: Promise.resolve({ childId: verificationIdA }) }
    );
    expect(detailRevoked.status).toBe(404);
    const listAfterRevoke = await (
      await listParentChildren(parentRequest())
    ).json();
    expect(listAfterRevoke).toEqual({
      children: [{ id: verificationIdB, name: 'Anh' }],
    });

    // Re-verifying child A restores consent only; prior metric release stays revoked.
    expect(
      (await staffCall({ type: 'verify' }, store.rpc, { linkId: linkIdA }))
        .status
    ).toBe(201);
    const report = preview1.items.find(
      (i: { kind: string }) => i.kind === 'report'
    );
    const oldConsent = await staffCall(
      { type: 'publish', verificationId: verificationIdA },
      store.rpc,
      { items: [{ kind: 'report', id: reportId, digest: report.digest }] }
    );
    expect(oldConsent.status).toBe(409);
    expect(await oldConsent.json()).toEqual({ error: 'preview_stale' });
    const afterReverify = await (
      await getParentChild(parentRequest(`/${verificationIdA}`), {
        params: Promise.resolve({ childId: verificationIdA }),
      })
    ).json();
    expect(afterReverify).toEqual({
      child: { id: verificationIdA, name: 'Đan' },
      results: [],
      invoices: [],
    });
  });
});
