import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  admin: vi.fn(),
  allowed: true,
  hitWindows: vi.fn(),
  member: true,
  normalizedWsId: '11111111-1111-4111-8111-111111111111',
  publish: vi.fn(),
  rpc: vi.fn(),
  signedIn: true,
}));

vi.mock('@tuturuuu/utils/abuse-guard/select', () => ({
  selectAbuseGuard: () => ({
    kind: 'durable-object',
    client: { hitWindows: state.hitWindows },
  }),
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: state.admin,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({
    ok: state.member,
    error: state.member ? undefined : 'membership_missing',
  }),
  getPermissions: async () => ({
    containsPermission: (perm: string) =>
      perm === 'view_transactions' && state.allowed,
  }),
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async () => state.normalizedWsId,
}));

vi.mock('@/lib/finance/bill-splits/realtime', () => ({
  publishBillSplitActivity: state.publish,
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (
      request: NextRequest,
      context: { params: { wsId: string; splitId: string } }
    ) =>
      state.signedIn
        ? handler(
            request,
            {
              user: { id: '22222222-2222-4222-8222-222222222222' },
              supabase: {},
            },
            context.params
          )
        : NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
}));

import { GET, POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const SPLIT_ID = '33333333-3333-4333-8333-333333333333';
const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const FROM_ID = '55555555-5555-4555-8555-555555555555';
const TO_ID = '66666666-6666-4666-8666-666666666666';
const REPORT_ID = '77777777-7777-4777-8777-777777777777';

// Minimal valid 8-byte PNG header
const VALID_PNG_BASE64 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452',
  'hex'
).toString('base64');

function makeReq(method: 'GET' | 'POST', body?: string) {
  return new NextRequest(
    `https://example.test/api/v1/workspaces/personal/finance/bill-splits/${SPLIT_ID}/activity`,
    { method, body }
  );
}

describe('Finance bill split activity route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ENABLE_FINANCE_BILL_SPLITS', 'true');
    state.signedIn = true;
    state.member = true;
    state.allowed = true;
    state.normalizedWsId = WS_ID;
    state.admin.mockResolvedValue({ schema: () => ({ rpc: state.rpc }) });
    state.hitWindows.mockResolvedValue({ ok: true });
    state.rpc.mockResolvedValue({ data: [], error: null });
    state.publish.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enforces 401 signed-out, 404 non-member, and 403 missing permission without touching admin store', async () => {
    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };

    state.signedIn = false;
    expect((await GET(makeReq('GET'), ctx)).status).toBe(401);
    expect(
      (
        await POST(
          makeReq(
            'POST',
            JSON.stringify({
              kind: 'comment',
              eventId: EVENT_ID,
              comment: 'hi',
            })
          ),
          ctx
        )
      ).status
    ).toBe(401);

    state.signedIn = true;
    state.member = false;
    const nonMember = await GET(makeReq('GET'), ctx);
    expect(nonMember.status).toBe(404);
    expect(await nonMember.json()).toEqual({ message: 'Not found' });

    state.member = true;
    state.allowed = false;
    const noPerm = await POST(
      makeReq(
        'POST',
        JSON.stringify({ kind: 'comment', eventId: EVENT_ID, comment: 'hi' })
      ),
      ctx
    );
    expect(noPerm.status).toBe(403);
    expect(await noPerm.json()).toEqual({
      message: 'Insufficient permissions',
    });

    expect(state.admin).not.toHaveBeenCalled();
    expect(state.publish).not.toHaveBeenCalled();
  });

  it('validates splitId, JSON body, oversized payloads, unexpected fields, and payment proof magic bytes', async () => {
    const badId = await GET(makeReq('GET'), {
      params: { wsId: 'personal', splitId: 'not-a-uuid' },
    });
    expect(badId.status).toBe(400);
    expect(await badId.json()).toEqual({ message: 'Invalid split' });

    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };

    expect((await POST(makeReq('POST', '{bad-json'), ctx)).status).toBe(400);

    const oversized = await POST(
      makeReq('POST', JSON.stringify({ pad: 'a'.repeat(370_000) })),
      ctx
    );
    expect(oversized.status).toBe(413);

    const extraField = await POST(
      makeReq(
        'POST',
        JSON.stringify({
          kind: 'comment',
          eventId: EVENT_ID,
          comment: 'paid',
          p_ws_id: OTHER_WS_ID,
        })
      ),
      ctx
    );
    expect(extraField.status).toBe(400);
    expect(await extraField.json()).toEqual({ message: 'Invalid activity' });

    const spoofedProof = await POST(
      makeReq(
        'POST',
        JSON.stringify({
          kind: 'payment_report',
          eventId: EVENT_ID,
          from: FROM_ID,
          to: TO_ID,
          amountMinor: 500,
          proof: {
            contentType: 'image/png',
            base64: Buffer.from('<script>alert(1)</script>').toString('base64'),
          },
        })
      ),
      ctx
    );
    expect(spoofedProof.status).toBe(400);
    expect(await spoofedProof.json()).toEqual({
      message: 'Invalid payment proof',
    });
    expect(state.admin).not.toHaveBeenCalled();
  });

  it('never leaks database error messages on store failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'rls policy bill_splits_ws_isolation' },
    });
    const crossWs = await GET(makeReq('GET'), ctx);
    expect(crossWs.status).toBe(404);
    const crossWsBody = await crossWs.json();
    expect(crossWsBody).toEqual({ message: 'Not found' });
    expect(JSON.stringify(crossWsBody)).not.toContain(
      'bill_splits_ws_isolation'
    );

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'XX000', message: 'internal SQL relation secrets' },
    });
    const internal = await GET(makeReq('GET'), ctx);
    expect(internal.status).toBe(500);
    const internalBody = await internal.json();
    expect(internalBody).toEqual({ message: 'Bill split request failed' });
    expect(JSON.stringify(internalBody)).not.toContain('SQL');
  });

  it('returns exact response shapes and scopes GET and POST RPC calls to the normalized workspace', async () => {
    state.normalizedWsId = OTHER_WS_ID;
    const ctx = {
      params: { wsId: OTHER_WS_ID, splitId: SPLIT_ID.toUpperCase() },
    };

    const items = [{ id: EVENT_ID, kind: 'comment', comment: 'Settled' }];
    state.rpc.mockResolvedValueOnce({ data: items, error: null });
    const getRes = await GET(makeReq('GET'), ctx);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await getRes.json()).toEqual({ data: items });
    expect(state.admin).toHaveBeenCalledWith({
      noCookie: true,
      auditActorId: ACTOR_ID,
    });
    expect(state.rpc).toHaveBeenCalledWith('read_finance_bill_split_activity', {
      p_ws_id: OTHER_WS_ID,
      p_actor_id: ACTOR_ID,
      p_split_id: SPLIT_ID,
    });

    state.rpc.mockResolvedValueOnce({ data: REPORT_ID, error: null });
    const proofRes = await POST(
      makeReq(
        'POST',
        JSON.stringify({
          kind: 'payment_report',
          eventId: EVENT_ID,
          from: FROM_ID,
          to: TO_ID,
          amountMinor: 2500,
          proof: { contentType: 'image/png', base64: VALID_PNG_BASE64 },
        })
      ),
      ctx
    );
    expect(proofRes.status).toBe(200);
    expect(proofRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await proofRes.json()).toEqual({ id: REPORT_ID });
    expect(state.rpc).toHaveBeenCalledWith(
      'report_finance_bill_split_with_proof',
      {
        p_ws_id: OTHER_WS_ID,
        p_actor_id: ACTOR_ID,
        p_split_id: SPLIT_ID,
        p_event_id: EVENT_ID,
        p_from_id: FROM_ID,
        p_to_id: TO_ID,
        p_amount_minor: 2500,
        p_content_type: 'image/png',
        p_proof_base64: VALID_PNG_BASE64,
      }
    );
    expect(state.publish).toHaveBeenCalledWith(
      OTHER_WS_ID,
      SPLIT_ID,
      REPORT_ID
    );

    state.rpc.mockResolvedValueOnce({ data: EVENT_ID, error: null });
    const confirmRes = await POST(
      makeReq(
        'POST',
        JSON.stringify({
          kind: 'payment_confirm',
          eventId: EVENT_ID,
          reportId: REPORT_ID,
        })
      ),
      ctx
    );
    expect(confirmRes.status).toBe(200);
    expect(await confirmRes.json()).toEqual({ id: EVENT_ID });
    expect(state.rpc).toHaveBeenCalledWith(
      'write_finance_bill_split_activity',
      {
        p_ws_id: OTHER_WS_ID,
        p_actor_id: ACTOR_ID,
        p_split_id: SPLIT_ID,
        p_event_id: EVENT_ID,
        p_kind: 'payment_confirm',
        p_report_id: REPORT_ID,
      }
    );
  });
});
