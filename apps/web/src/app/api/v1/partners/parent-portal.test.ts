// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as invoice } from './easy/parent/children/[childId]/invoices/[invoiceId]/route';
import { GET as report } from './easy/parent/children/[childId]/reports/[reportId]/route';
import { GET as reports } from './easy/parent/children/[childId]/reports/route';
import { GET as detail } from './easy/parent/children/[childId]/route';
import { GET as list } from './easy/parent/children/route';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  mfa: vi.fn(),
  claims: vi.fn(),
  schema: vi.fn(),
  rpc: vi.fn(),
  suspension: vi.fn(),
  challenge: vi.fn(),
  rateLimit: vi.fn(),
  authFailure: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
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
  extractIPFromHeaders: () => '203.0.113.7',
  isIPBlocked: async () => null,
  recordApiAuthFailure: mocks.authFailure,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: mocks.suspension,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.rateLimit,
}));
vi.mock('@/lib/abuse-risk', () => ({
  resolveWebAbuseDecision: async () => ({}),
  enforceAdaptiveStepUpChallenge: mocks.challenge,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
}));

const parent = '01000000-0000-4000-8000-000000000001';
const child = { id: '01000000-0000-4000-8000-000000000002', name: 'Sam' };
const publishedAt = '2026-01-01T00:00:00+00:00';
const record = {
  child,
  results: [
    {
      id: '01000000-0000-4000-8000-000000000003',
      title: 'Reading',
      result: 'Complete',
      grade: '8',
      feedback: 'Good',
      publishedAt,
    },
  ],
  invoices: [
    {
      id: '01000000-0000-4000-8000-000000000004',
      amount: '9007199254740993.123456',
      paidAmount: '1',
      currency: 'VND',
      publishedAt,
    },
  ],
};

function request(suffix = '', headers: Record<string, string> = {}) {
  const url = 'https://example.test/api/v1/partners/easy/parent/children';
  return new NextRequest(url + suffix, {
    headers: { authorization: 'Bearer test-session', ...headers },
  });
}

function loadChild(childId = child.id) {
  return detail(request('/' + childId), {
    params: Promise.resolve({ childId }),
  });
}

describe('EASY parent reads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockReset();
    mocks.challenge.mockResolvedValue(null);
    mocks.rateLimit
      .mockReset()
      .mockResolvedValue({ allowed: true, headers: {} });
    mocks.claims.mockResolvedValue({
      data: {
        claims: {
          sub: parent,
          session_id: 'synthetic',
          role: 'authenticated',
          aal: 'aal1',
        },
      },
      error: null,
    });
    mocks.mfa.mockResolvedValue({
      status: 'allowed',
      userId: parent,
      proof: null,
    });
    mocks.session.mockResolvedValue({ user: { id: parent }, authError: null });
    mocks.suspension.mockResolvedValue({ suspended: false });
    mocks.schema.mockReturnValue({ rpc: mocks.rpc });
  });

  it('binds only the verified subject and fixed partner, including for empty lists', async () => {
    mocks.rpc.mockResolvedValue({ data: { children: [] }, error: null });
    const response = await list(
      request('', { 'x-workspace-id': 'other', 'x-parent-id': 'other' })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ children: [] });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.claims).toHaveBeenCalledWith('test-session');
    expect(mocks.schema).toHaveBeenCalledWith('private');
    expect(mocks.rpc).toHaveBeenCalledWith('read_partner_parent_portal', {
      p_partner: 'easy',
      p_parent_id: parent,
    });
  });

  it('keeps decimal precision and binds the selected child on every call', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: record, error: null });
    const response = await loadChild();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(record);
    expect(mocks.rpc).toHaveBeenCalledWith('read_partner_parent_portal', {
      p_partner: 'easy',
      p_parent_id: parent,
      p_child_id: child.id,
    });
    mocks.rpc.mockResolvedValueOnce({ data: { child: null }, error: null });
    const revoked = await loadChild();
    expect(revoked.status).toBe(404);
    expect(revoked.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('orders names in Vietnamese, breaking ties by id and listing unnamed children last', async () => {
    const children = ['Đan', null, 'Anh', '  anh ', 'Duy', '  ', 'Bảo'].map(
      (name, i) => ({ id: child.id.slice(0, -1) + i, name })
    );
    mocks.rpc.mockResolvedValue({
      data: { children: children.toReversed() },
      error: null,
    });
    const response = await list(request());
    expect(await response.json()).toEqual({
      children: [2, 3, 6, 4, 0, 1, 5].map((i) => children[i]),
    });
  });

  it('omits only invoices with invalid amounts and marks incomplete lists', async () => {
    const invoice = record.invoices[0];
    for (const field of ['amount', 'paidAmount']) {
      for (const value of [
        '1.1234567',
        'NaN',
        'Infinity',
        '1e3',
        '1,500',
        '',
        null,
        17,
      ]) {
        const invalid = { ...invoice, id: parent, [field]: value };
        for (const invoices of [record.invoices, []]) {
          mocks.rpc.mockResolvedValueOnce({
            data: { ...record, invoices: [invalid, ...invoices] },
            error: null,
          });
          const response = await loadChild();
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({
            ...record,
            invoices,
            invoicesIncomplete: true,
          });
          expect(response.headers.get('cache-control')).toBe(
            'private, no-store'
          );
        }
      }
    }
  });

  it('validates structure, caps and identity before dropping invalid amounts', async () => {
    const invalid = { ...record.invoices[0], amount: 'NaN' };
    for (const invoices of [
      [{ ...invalid, privateNote: 'internal' }],
      [{ ...invalid, currency: 'bad' }],
      [{ ...invalid, id: 'bad' }],
      [{ ...invalid, paidAmount: {} }],
      Array.from({ length: 51 }, () => invalid),
    ]) {
      mocks.rpc.mockResolvedValueOnce({
        data: { ...record, invoices },
        error: null,
      });
      expect((await loadChild()).status).toBe(503);
    }
  });

  it('passes GET reads through the challenge guard and normalizes refusals', async () => {
    for (const get of [() => list(request()), () => loadChild()]) {
      mocks.challenge.mockResolvedValueOnce(
        new Response('internal', { status: 403 })
      );
      const response = await get();
      expect(mocks.challenge).toHaveBeenLastCalledWith(
        expect.objectContaining({ method: 'GET', isRead: true })
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'forbidden' });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('requires a current native user and matching bearer', async () => {
    mocks.session.mockResolvedValueOnce({
      user: null,
      authError: { status: 403, code: 'bad_jwt' },
    });
    expect((await list(request())).status).toBe(401);
    expect(mocks.authFailure).toHaveBeenCalledExactlyOnceWith(
      '203.0.113.7',
      '/api/v1/partners/easy/parent/children'
    );
    mocks.session.mockResolvedValueOnce({
      user: { id: child.id },
      authError: null,
    });
    expect((await list(request())).status).toBe(401);
    mocks.session.mockResolvedValueOnce({
      user: { id: parent, is_anonymous: true },
      authError: null,
    });
    expect((await list(request())).status).toBe(401);
    expect((await list(request('', { cookie: 'session=test' }))).status).toBe(
      401
    );
    expect((await list(request('', { authorization: '' }))).status).toBe(401);
    mocks.claims.mockResolvedValueOnce({
      data: null,
      error: { status: 400, code: 'invalid_jwt' },
    });
    expect((await list(request())).status).toBe(401);
    mocks.claims.mockResolvedValueOnce({
      data: { claims: { sub: parent, role: 'authenticated' } },
      error: null,
    });
    expect((await list(request())).status).toBe(401);
    mocks.suspension.mockResolvedValueOnce({
      suspended: true,
      reason: 'internal',
    });
    const suspended = await list(request());
    expect(suspended.status).toBe(403);
    expect(await suspended.json()).toEqual({ error: 'forbidden' });
    expect(mocks.schema).not.toHaveBeenCalled();
  });

  it('returns 503 without counting a failure when Auth is unavailable', async () => {
    for (const outage of [{ status: 0 }, { status: 503 }]) {
      for (const get of [() => list(request()), () => loadChild()]) {
        mocks.session.mockResolvedValueOnce({ user: null, authError: outage });
        const session = await get();
        expect(session.status).toBe(503);
        expect(session.headers.get('cache-control')).toBe('private, no-store');
        mocks.claims.mockResolvedValueOnce({ data: null, error: outage });
        const claims = await get();
        expect(claims.status).toBe(503);
        expect(await claims.json()).toEqual({ error: 'unavailable' });
      }
    }
    expect(mocks.authFailure).not.toHaveBeenCalled();
    expect(mocks.schema).not.toHaveBeenCalled();
  });

  it('limits reads to 60 a minute by IP and by user before any portal read', async () => {
    const limited = () =>
      Response.json(
        { error: 'Too Many Requests' },
        { status: 429, headers: { 'Retry-After': '10' } }
      );
    mocks.rateLimit.mockResolvedValueOnce(limited());
    const byIp = await list(request());
    expect(byIp.status).toBe(429);
    expect(byIp.headers.get('retry-after')).toBe('10');
    expect(byIp.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.rateLimit).toHaveBeenLastCalledWith(
      'session:ip:read:203.0.113.7',
      { windowMs: 60_000, maxRequests: 60 }
    );
    expect(mocks.session).not.toHaveBeenCalled();

    mocks.rateLimit
      .mockResolvedValueOnce({ allowed: true, headers: {} })
      .mockResolvedValueOnce(limited());
    expect((await list(request())).status).toBe(429);
    expect(mocks.rateLimit).toHaveBeenLastCalledWith(
      `session:user:read:${parent}`,
      { windowMs: 60_000, maxRequests: 60 }
    );
    expect(mocks.schema).not.toHaveBeenCalled();
  });

  it('denies partial MFA sessions and fails closed on assurance outages', async () => {
    mocks.mfa.mockResolvedValueOnce({ status: 'required', userId: parent });
    expect((await list(request())).status).toBe(403);
    mocks.mfa.mockRejectedValueOnce(new Error('Account assurance unavailable'));
    expect((await loadChild()).status).toBe(503);
    mocks.session.mockResolvedValueOnce({
      user: { id: parent, factors: [{ status: 'verified' }] },
      authError: null,
    });
    expect((await list(request())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects selectors and malformed handles before any portal read', async () => {
    expect((await list(request('?wsId=other'))).status).toBe(400);
    expect((await loadChild('bad')).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('fails closed on a wrong child, unexpected fields or schema outage', async () => {
    for (const data of [
      { ...record, child: { ...child, id: parent } },
      { ...record, child: { ...child, guardian: 'internal' } },
      { ...record, invoices: [{ ...record.invoices[0], note: 'internal' }] },
      {
        ...record,
        results: [{ ...record.results[0], source_context: 'internal' }],
      },
      null,
    ]) {
      mocks.rpc.mockResolvedValueOnce({ data, error: null });
      expect((await loadChild()).status).toBe(503);
    }
    mocks.rpc.mockResolvedValueOnce({
      data: record,
      error: { message: 'internal' },
    });
    const response = await loadChild();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'unavailable' });
    mocks.rpc.mockRejectedValueOnce(new Error('internal'));
    expect((await list(request())).status).toBe(503);
  });

  it('reads reports for the verified parent only, and hides missing ones', async () => {
    const reportId = record.results[0]?.id ?? '';
    const load = (id?: string) =>
      id === undefined
        ? reports(request(`/${child.id}/reports`), {
            params: Promise.resolve({ childId: child.id }),
          })
        : report(request(`/${child.id}/reports/${id}`), {
            params: Promise.resolve({ childId: child.id, reportId: id }),
          });

    mocks.rpc.mockResolvedValueOnce({
      data: { child, reports: [] },
      error: null,
    });
    const daily = {
      id: reportId,
      className: 'Math',
      publishedAt: '2026-01-01T00:00:00+00:00',
      lesson: {
        date: '2026-01-01',
        title: 'Unit 3',
        summary: 'We read a story.',
        status: null,
        feedback: null,
        homework: [],
        homeworkCompleted: true,
      },
    };
    mocks.rpc.mockResolvedValueOnce({
      data: { child, daily: [daily] },
      error: null,
    });
    const listed = await load();
    expect(listed.status).toBe(200);
    expect(listed.headers.get('cache-control')).toBe('private, no-store');
    expect(await listed.json()).toEqual({ child, reports: [], daily: [daily] });
    const owner = {
      p_partner: 'easy',
      p_parent_id: parent,
      p_child_id: child.id,
    };
    expect(mocks.rpc.mock.calls.slice(-3)).toEqual([
      ['read_partner_parent_reports', owner],
      ['read_partner_parent_daily', owner],
      ['read_partner_parent_hand_ins', owner],
    ]);

    // Daily reports that cannot be read leave the monthly ones.
    for (const answer of [
      { data: null, error: { code: 'PGRST202' } },
      { data: { child, daily: [{ ...daily, email: 'x' }] }, error: null },
      {
        data: { child: { ...child, id: reportId }, daily: [daily] },
        error: null,
      },
    ]) {
      mocks.rpc.mockResolvedValueOnce({
        data: { child, reports: [] },
        error: null,
      });
      mocks.rpc.mockResolvedValueOnce(answer);
      expect(await (await load()).json()).toEqual({ child, reports: [] });
    }

    mocks.rpc.mockResolvedValueOnce({
      data: { child, report: null },
      error: null,
    });
    expect((await load(reportId)).status).toBe(404);
    expect(mocks.rpc).toHaveBeenLastCalledWith('read_partner_parent_reports', {
      p_partner: 'easy',
      p_parent_id: parent,
      p_child_id: child.id,
      p_report_id: reportId,
    });

    // Before the migration reaches the database the function is missing.
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202' },
    });
    expect((await load()).status).toBe(503);

    mocks.rpc.mockClear();
    expect((await load('bad')).status).toBe(404);
    mocks.mfa.mockResolvedValueOnce({ status: 'required', userId: parent });
    expect((await load(reportId)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reads one invoice for the verified parent only', async () => {
    const invoiceId = record.results[0]?.id ?? '';
    const load = (id: string) =>
      invoice(request(`/${child.id}/invoices/${id}`), {
        params: Promise.resolve({ childId: child.id, invoiceId: id }),
      });
    mocks.rpc.mockResolvedValueOnce({
      data: { child, invoice: null },
      error: null,
    });
    expect((await load(invoiceId)).status).toBe(404);
    expect(mocks.rpc).toHaveBeenLastCalledWith('read_partner_parent_invoice', {
      p_partner: 'easy',
      p_parent_id: parent,
      p_child_id: child.id,
      p_invoice_id: invoiceId,
    });

    // A field nobody reviewed is refused, not passed on.
    mocks.rpc.mockResolvedValueOnce({
      data: { child, invoice: { id: invoiceId, note: 'internal' } },
      error: null,
    });
    const refused = await load(invoiceId);
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: 'unavailable' });

    mocks.rpc.mockClear();
    expect((await load('bad')).status).toBe(404);
    mocks.mfa.mockResolvedValueOnce({ status: 'required', userId: parent });
    expect((await load(invoiceId)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
