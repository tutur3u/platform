import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const { authorizeAiCreditGrantRequest, rpc } = vi.hoisted(() => ({
  authorizeAiCreditGrantRequest: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
}));

vi.mock('@/lib/ai-credit-grants/server', () => ({
  authorizeAiCreditGrantRequest,
  privateTransport: () => ({ rpc }),
}));

vi.mock('../access', () => ({
  authorizeAiCreditsAdminRequest: vi.fn(),
}));

const BALANCE = 'b0000000-0000-4000-8000-000000000001';
const ACTOR = '11111111-1111-4111-8111-111111111111';
const REQUEST = 'c0000000-0000-4000-8000-000000000009';

function admin() {
  // Any direct table access would be a read-modify-write of the balance.
  const from = vi.fn();
  authorizeAiCreditGrantRequest.mockResolvedValue({
    ok: true,
    sbAdmin: { from },
    user: { id: ACTOR },
  });
  return { from };
}

function post(body: unknown) {
  return new Request('http://localhost/api/v1/admin/ai-credits/balances', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

describe('POST /api/v1/admin/ai-credits/balances', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('refuses callers without the grant permission', async () => {
    authorizeAiCreditGrantRequest.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'forbidden' }, { status: 403 }),
    });

    const response = await POST(
      post({ balance_id: BALANCE, amount: '5', request_id: REQUEST })
    );

    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a JSON number amount, whose precision is already lost', async () => {
    admin();

    const response = await POST(
      post({ balance_id: BALANCE, amount: 5, request_id: REQUEST })
    );

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requires the idempotency key it promises retry safety for', async () => {
    admin();

    const response = await POST(post({ balance_id: BALANCE, amount: '5' }));

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('grants through the audited function against the exact balance', async () => {
    const { from } = admin();
    rpc.mockResolvedValue({
      data: { id: REQUEST, amount: '5.0000', replayed: false },
      error: null,
    });

    const response = await POST(
      post({
        balance_id: BALANCE,
        amount: '5',
        reason: 'Support credit',
        request_id: REQUEST,
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, bonusAdded: 5 });
    expect(rpc).toHaveBeenCalledWith('grant_workspace_ai_credits', {
      p_actor_id: ACTOR,
      p_request_id: REQUEST,
      p_ws_id: null,
      p_balance_id: BALANCE,
      p_amount: '5',
      p_reason: 'Support credit',
      p_max_amount: 100_000,
      p_user_id: null,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('keeps every concurrent grant: no read-modify-write of the balance', async () => {
    const { from } = admin();
    // The database applies each grant as one atomic increment; model it here.
    let bonus = 0;
    rpc.mockImplementation(async (_name, args: { p_amount: string }) => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
      bonus += Number(args.p_amount);
      return { data: { amount: args.p_amount, replayed: false }, error: null };
    });

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        POST(
          post({
            balance_id: BALANCE,
            amount: '3',
            request_id: crypto.randomUUID(),
          })
        )
      )
    );

    expect(responses.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(bonus).toBe(30);
    expect(from).not.toHaveBeenCalled();
  });

  it('passes the caller request id through so retries replay', async () => {
    admin();
    rpc.mockResolvedValue({
      data: { amount: '5', replayed: true },
      error: null,
    });

    await POST(post({ balance_id: BALANCE, amount: '5', request_id: REQUEST }));
    await POST(post({ balance_id: BALANCE, amount: '5', request_id: REQUEST }));

    expect(rpc.mock.calls.map(([, args]) => args.p_request_id)).toEqual([
      REQUEST,
      REQUEST,
    ]);
  });

  it('accepts the large-amount confirmation', async () => {
    admin();
    rpc.mockResolvedValue({
      data: { amount: '50000', replayed: false },
      error: null,
    });

    const response = await POST(
      post({
        balance_id: BALANCE,
        amount: '50000',
        request_id: REQUEST,
        confirm_large: true,
      })
    );

    expect(response.status).toBe(200);
  });

  it.each([
    ['50000', null, 400, 'confirmation_required'],
    ['1.00001', null, 400, 'invalid'],
    ['1.000000000000000001', null, 400, 'invalid'],
    ['5', '40001', 409, 'conflict'],
    ['5', 'P0002', 404, 'not_found'],
    ['5', 'PGRST202', 503, 'unavailable'],
  ])(
    'maps amount %s / %s to HTTP %i',
    async (amount, sqlState, status, code) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      admin();
      rpc.mockResolvedValue({ data: null, error: { code: sqlState } });

      const response = await POST(
        post({ balance_id: BALANCE, amount, request_id: REQUEST })
      );

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code });
      error.mockRestore();
    }
  );
});
