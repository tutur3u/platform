import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  admin: vi.fn(),
  grantedPermission: 'create_transactions' as string | null,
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

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: state.admin,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({
    ok: state.member,
    error: state.member ? undefined : 'membership_missing',
  }),
  getPermissions: async () => ({
    containsPermission: (perm: string) => perm === state.grantedPermission,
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

import { POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const SPLIT_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '44444444-4444-4444-8444-444444444444';
const REMINDER_ID = '55555555-5555-4555-8555-555555555555';

function makeReq(body?: string) {
  return new NextRequest(
    `https://example.test/api/v1/workspaces/personal/finance/bill-splits/${SPLIT_ID}/reminders`,
    { method: 'POST', body }
  );
}

describe('Finance bill split reminders route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ENABLE_FINANCE_BILL_SPLITS', 'true');
    vi.stubEnv('ENABLE_FINANCE_BILL_SPLIT_REMINDERS', 'true');
    state.signedIn = true;
    state.member = true;
    state.grantedPermission = 'create_transactions';
    state.normalizedWsId = WS_ID;
    state.admin.mockResolvedValue({ schema: () => ({ rpc: state.rpc }) });
    state.hitWindows.mockResolvedValue({ ok: true });
    state.rpc.mockResolvedValue({ data: REMINDER_ID, error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enforces feature flag, 401 signed-out, 404 non-member, and 403 view-only member without admin calls', async () => {
    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };
    const validBody = JSON.stringify({ participantId: PARTICIPANT_ID });

    vi.stubEnv('ENABLE_FINANCE_BILL_SPLIT_REMINDERS', '');
    const disabled = await POST(makeReq(validBody), ctx);
    expect(disabled.status).toBe(404);
    expect(await disabled.json()).toEqual({ message: 'Not found' });
    expect(state.hitWindows).not.toHaveBeenCalled();

    vi.stubEnv('ENABLE_FINANCE_BILL_SPLIT_REMINDERS', 'true');
    state.signedIn = false;
    expect((await POST(makeReq(validBody), ctx)).status).toBe(401);

    state.signedIn = true;
    state.member = false;
    const nonMember = await POST(makeReq(validBody), ctx);
    expect(nonMember.status).toBe(404);
    expect(await nonMember.json()).toEqual({ message: 'Not found' });

    state.member = true;
    state.grantedPermission = 'view_transactions';
    const viewOnly = await POST(makeReq(validBody), ctx);
    expect(viewOnly.status).toBe(403);
    expect(await viewOnly.json()).toEqual({
      message: 'Insufficient permissions',
    });

    expect(state.admin).not.toHaveBeenCalled();
  });

  it('rejects malformed splitId, malformed participantId, oversized bodies, and unexpected fields', async () => {
    const badSplit = await POST(
      makeReq(JSON.stringify({ participantId: PARTICIPANT_ID })),
      { params: { wsId: 'personal', splitId: 'bad-id' } }
    );
    expect(badSplit.status).toBe(400);
    expect(await badSplit.json()).toEqual({ message: 'Invalid split' });

    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };

    const badJson = await POST(makeReq('{'), ctx);
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ message: 'Invalid reminder' });

    const badParticipant = await POST(
      makeReq(JSON.stringify({ participantId: 'not-a-uuid' })),
      ctx
    );
    expect(badParticipant.status).toBe(400);

    const oversized = await POST(
      makeReq(
        JSON.stringify({
          participantId: PARTICIPANT_ID,
          pad: 'x'.repeat(3000),
        })
      ),
      ctx
    );
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toEqual({ message: 'Invalid reminder' });

    const extraField = await POST(
      makeReq(
        JSON.stringify({
          participantId: PARTICIPANT_ID,
          wsId: OTHER_WS_ID,
        })
      ),
      ctx
    );
    expect(extraField.status).toBe(400);
    expect(await extraField.json()).toEqual({ message: 'Invalid reminder' });

    expect(state.admin).not.toHaveBeenCalled();
  });

  it('maps quota/store errors without leaking internal database details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = { params: { wsId: 'personal', splitId: SPLIT_ID } };
    const validBody = JSON.stringify({ participantId: PARTICIPANT_ID });

    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PT429', message: 'internal rate table details' },
    });
    const quota = await POST(makeReq(validBody), ctx);
    expect(quota.status).toBe(429);
    const quotaBody = await quota.json();
    expect(quotaBody).toEqual({ message: 'Reminder quota reached' });
    expect(JSON.stringify(quotaBody)).not.toContain('rate table');

    state.rpc.mockResolvedValueOnce({ data: null, error: null });
    const unavailable = await POST(makeReq(validBody), ctx);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({
      message: 'Reminder is temporarily unavailable',
    });
  });

  it('schedules a reminder scoped to the normalized workspace and returns exact shape', async () => {
    state.normalizedWsId = OTHER_WS_ID;
    const res = await POST(
      makeReq(JSON.stringify({ participantId: PARTICIPANT_ID.toUpperCase() })),
      { params: { wsId: OTHER_WS_ID, splitId: SPLIT_ID.toUpperCase() } }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ id: REMINDER_ID });
    expect(state.admin).toHaveBeenCalledWith({
      noCookie: true,
      auditActorId: ACTOR_ID,
    });
    expect(state.rpc).toHaveBeenCalledWith(
      'schedule_finance_bill_split_reminder',
      {
        p_ws_id: OTHER_WS_ID,
        p_actor_id: ACTOR_ID,
        p_split_id: SPLIT_ID,
        p_participant_id: PARTICIPANT_ID,
      }
    );
  });
});
