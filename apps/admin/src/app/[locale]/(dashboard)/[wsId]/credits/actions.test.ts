import { beforeEach, describe, expect, it, vi } from 'vitest';
import { grantWorkspaceAiCreditsAction } from './actions';

const { authorizeAiCreditGrantRequest, rpc } = vi.hoisted(() => ({
  authorizeAiCreditGrantRequest: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/ai-credit-grants/server', () => ({
  authorizeAiCreditGrantRequest,
  privateTransport: () => ({ rpc }),
}));

const ACTOR = '11111111-1111-4111-8111-111111111111';
const input = {
  requestId: 'c0000000-0000-4000-8000-000000000001',
  wsId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  memberId: '44444444-4444-4444-8444-444444444444',
  amount: 25,
  reason: 'Support credit',
};

describe('grantWorkspaceAiCreditsAction', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('refuses non-admins without touching the database', async () => {
    authorizeAiCreditGrantRequest.mockResolvedValue({ ok: false });

    expect(await grantWorkspaceAiCreditsAction(input)).toEqual({
      status: 'error',
      code: 'forbidden',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('grants as the authenticated admin, never a client-supplied actor', async () => {
    authorizeAiCreditGrantRequest.mockResolvedValue({
      ok: true,
      sbAdmin: {},
      user: { id: ACTOR },
    });
    rpc.mockResolvedValue({
      data: { amount: '25.0000', replayed: false },
      error: null,
    });

    const result = await grantWorkspaceAiCreditsAction(input);

    expect(result).toMatchObject({ status: 'granted', replayed: false });
    expect(rpc).toHaveBeenCalledWith(
      'grant_workspace_ai_credits',
      expect.objectContaining({
        p_actor_id: ACTOR,
        p_user_id: input.memberId,
      })
    );
  });

  it('rejects an injected actor field as invalid input', async () => {
    authorizeAiCreditGrantRequest.mockResolvedValue({
      ok: true,
      sbAdmin: {},
      user: { id: ACTOR },
    });

    expect(
      await grantWorkspaceAiCreditsAction({ ...input, actorId: 'someone' })
    ).toEqual({ status: 'error', code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });
});
