import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  admin: vi.fn(),
  allowed: true,
  hitWindows: vi.fn(),
  member: true,
  normalizedWsId: '11111111-1111-4111-8111-111111111111',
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

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (
      request: NextRequest,
      context: { params: { wsId: string; splitId: string; reportId: string } }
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

import { GET } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const SPLIT_ID = '33333333-3333-4333-8333-333333333333';
const REPORT_ID = '44444444-4444-4444-8444-444444444444';
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function makeReq() {
  return new NextRequest(
    `https://example.test/api/v1/workspaces/personal/finance/bill-splits/${SPLIT_ID}/activity/${REPORT_ID}/proof`,
    { method: 'GET' }
  );
}

describe('Finance bill split payment proof route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ENABLE_FINANCE_BILL_SPLITS', 'true');
    state.signedIn = true;
    state.member = true;
    state.allowed = true;
    state.normalizedWsId = WS_ID;
    state.admin.mockResolvedValue({ schema: () => ({ rpc: state.rpc }) });
    state.hitWindows.mockResolvedValue({ ok: true });
    state.rpc.mockResolvedValue({
      data: {
        contentType: 'image/png',
        base64: PNG_BYTES.toString('base64'),
      },
      error: null,
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enforces 401 signed-out, 404 non-member, and 403 missing view_transactions without admin access', async () => {
    const ctx = {
      params: { wsId: 'personal', splitId: SPLIT_ID, reportId: REPORT_ID },
    };

    state.signedIn = false;
    expect((await GET(makeReq(), ctx)).status).toBe(401);

    state.signedIn = true;
    state.member = false;
    const nonMember = await GET(makeReq(), ctx);
    expect(nonMember.status).toBe(404);
    expect(await nonMember.json()).toEqual({ message: 'Not found' });

    state.member = true;
    state.allowed = false;
    const noPerm = await GET(makeReq(), ctx);
    expect(noPerm.status).toBe(403);
    expect(await noPerm.json()).toEqual({
      message: 'Insufficient permissions',
    });

    expect(state.admin).not.toHaveBeenCalled();
  });

  it('rejects malformed splitId or reportId before creating an admin client', async () => {
    const badSplit = await GET(makeReq(), {
      params: { wsId: 'personal', splitId: 'bad', reportId: REPORT_ID },
    });
    expect(badSplit.status).toBe(404);
    expect(await badSplit.json()).toEqual({ message: 'Not found' });

    const badReport = await GET(makeReq(), {
      params: { wsId: 'personal', splitId: SPLIT_ID, reportId: 'bad' },
    });
    expect(badReport.status).toBe(404);
    expect(await badReport.json()).toEqual({ message: 'Not found' });

    expect(state.admin).not.toHaveBeenCalled();
  });

  it('refuses unsafe MIME types and masks internal database errors without leaking details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = {
      params: { wsId: 'personal', splitId: SPLIT_ID, reportId: REPORT_ID },
    };

    state.rpc.mockResolvedValueOnce({
      data: { contentType: 'text/html', base64: 'PHNjcmlwdD4=' },
      error: null,
    });
    const htmlProof = await GET(makeReq(), ctx);
    expect(htmlProof.status).toBe(404);
    expect(await htmlProof.json()).toEqual({ message: 'Not found' });

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'cross-workspace secret row' },
    });
    const crossWs = await GET(makeReq(), ctx);
    expect(crossWs.status).toBe(404);
    const crossWsBody = await crossWs.json();
    expect(crossWsBody).toEqual({ message: 'Not found' });
    expect(JSON.stringify(crossWsBody)).not.toContain('secret row');

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'XX000', message: 'internal storage exception' },
    });
    const failed = await GET(makeReq(), ctx);
    expect(failed.status).toBe(500);
    const failedBody = await failed.json();
    expect(failedBody).toEqual({ message: 'Bill split request failed' });
    expect(JSON.stringify(failedBody)).not.toContain('storage exception');
  });

  it('streams binary proof with sandboxed download headers and strict workspace scoping', async () => {
    state.normalizedWsId = OTHER_WS_ID;
    const res = await GET(makeReq(), {
      params: {
        wsId: OTHER_WS_ID,
        splitId: SPLIT_ID.toUpperCase(),
        reportId: REPORT_ID.toUpperCase(),
      },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="payment-proof.png"'
    );
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');

    const bodyBytes = Buffer.from(await res.arrayBuffer());
    expect(bodyBytes.equals(PNG_BYTES)).toBe(true);

    expect(state.admin).toHaveBeenCalledWith({
      noCookie: true,
      auditActorId: ACTOR_ID,
    });
    expect(state.rpc).toHaveBeenCalledWith('read_finance_bill_split_proof', {
      p_ws_id: OTHER_WS_ID,
      p_actor_id: ACTOR_ID,
      p_split_id: SPLIT_ID,
      p_report_id: REPORT_ID,
    });
  });
});
