import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const query = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    upsert: vi.fn(),
    maybeSingle: vi.fn(),
  };
  return { query, settle: vi.fn(), schema: vi.fn(() => query) };
});
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: mocks.schema }),
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  settleAiStudioRun: mocks.settle,
}));

import {
  isPrivateChatBillingFailureSettled,
  privateChatBillingRequestId,
  reconcilePrivateChatFinalization,
  releaseUnstagedPrivateChatHold,
} from './private-chat-billing-receipt';

const receipt = {
  meetingId: 'meeting',
  workspaceId: 'workspace',
  userId: 'viewer',
  requestId: 'request',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.upsert.mockResolvedValue({ error: null });
});

it('replays only a recorded failed settlement for the exact receipt and payer', async () => {
  mocks.query.maybeSingle.mockResolvedValue({
    data: {
      id: 'billing-run',
      status: 'running',
      reserved_credits: 20,
      metadata: {
        meet_failed_settlement: {
          actualCredits: 12,
          inputTokens: 100,
        },
      },
    },
  });
  mocks.settle.mockResolvedValue(undefined);
  await expect(isPrivateChatBillingFailureSettled(receipt)).resolves.toBe(true);
  expect(mocks.query.eq.mock.calls).toEqual([
    ['request_id', privateChatBillingRequestId('meeting', 'viewer', 'request')],
    ['actor_id', 'viewer'],
    ['ws_id', 'workspace'],
    ['feature', 'chat'],
  ]);
  expect(mocks.settle).toHaveBeenCalledExactlyOnceWith({
    runId: 'billing-run',
    status: 'failed',
    errorClass: 'provider_failed',
    actualCredits: 12,
    inputTokens: 100,
  });
});

it.each([
  ['running', {}],
  ['reserved', { meet_failed_settlement: { actualCredits: 21 } }],
  ['succeeded', { meet_failed_settlement: { actualCredits: 0 } }],
])(
  'leaves a %s run alone without eligible failure evidence',
  async (status, metadata) => {
    mocks.query.maybeSingle.mockResolvedValue({
      data: { id: 'billing-run', status, reserved_credits: 20, metadata },
    });
    await expect(isPrivateChatBillingFailureSettled(receipt)).resolves.toBe(
      false
    );
    expect(mocks.settle).not.toHaveBeenCalled();
  }
);

it('keeps a failed settlement uncertain while the ledger is unavailable', async () => {
  mocks.query.maybeSingle.mockResolvedValue({
    data: {
      id: 'billing-run',
      status: 'reserved',
      reserved_credits: 20,
      metadata: { meet_failed_settlement: { actualCredits: 0 } },
    },
  });
  mocks.settle.mockRejectedValue(new Error('ledger unavailable'));
  await expect(isPrivateChatBillingFailureSettled(receipt)).rejects.toThrow(
    'ledger unavailable'
  );
});

const prepared = {
  runId: '4c07ef55-cdf5-4372-90fb-61132b6484e8',
  status: 'succeeded',
  actualCredits: 12,
  inputTokens: 11,
  usageSource: 'provider',
  answer: 'private reply',
} as const;
const ledgerRow = (status: string) => ({
  data: { status, reserved_credits: 20 },
});

it('replays a staged success after the first settlement fails without losing the answer reference', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('succeeded'));
  mocks.settle
    .mockRejectedValueOnce(new Error('ledger temporarily unavailable'))
    .mockResolvedValueOnce(undefined);
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('pending');
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  expect(mocks.settle).toHaveBeenCalledTimes(2);
  expect(mocks.settle.mock.calls[0]).toEqual(mocks.settle.mock.calls[1]);
  expect(JSON.stringify(mocks.settle.mock.calls)).not.toContain(
    prepared.answer
  );
});

it('confirms a committed settlement even when its RPC response is lost', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('succeeded'))
    .mockResolvedValueOnce(ledgerRow('succeeded'));
  mocks.settle.mockRejectedValueOnce(new Error('response lost'));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  expect(mocks.settle).toHaveBeenCalledOnce();
});

it('never returns text for an expired reservation', async () => {
  mocks.query.maybeSingle.mockResolvedValueOnce(ledgerRow('aborted'));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('failed');
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('confirms a zero-credit release after losing the settlement response', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce({ data: { id: 'billing-run', status: 'reserved' } })
    .mockResolvedValueOnce({ data: { id: 'billing-run', status: 'aborted' } });
  mocks.settle.mockRejectedValueOnce(new Error('response lost'));
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(true);
  expect(mocks.query.eq).toHaveBeenCalledWith('actor_id', receipt.userId);
  expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', receipt.workspaceId);
  expect(mocks.settle).toHaveBeenCalledExactlyOnceWith({
    runId: 'billing-run',
    status: 'aborted',
    errorClass: 'private_chat_unstaged',
    actualCredits: 0,
  });
});

it('keeps the receipt pending when an unstaged release cannot be confirmed', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce({ data: { id: 'billing-run', status: 'reserved' } })
    .mockResolvedValueOnce({ error: { code: 'unavailable' } });
  mocks.settle.mockRejectedValueOnce(new Error('ledger unavailable'));
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(false);
});

it('fences a late reservation before allowing a fresh request for an unstarted run', async () => {
  const requestId = privateChatBillingRequestId(
    receipt.meetingId,
    receipt.userId,
    receipt.requestId
  );
  mocks.query.maybeSingle.mockResolvedValueOnce({
    data: { id: 'cancellation', status: 'aborted' },
  });
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(true);
  expect(mocks.query.upsert).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      actor_id: receipt.userId,
      ws_id: receipt.workspaceId,
      request_id: requestId,
      idempotency_key: requestId,
      status: 'aborted',
    }),
    { onConflict: 'request_id', ignoreDuplicates: true }
  );
  expect(mocks.query.upsert).toHaveBeenCalledBefore(mocks.query.maybeSingle);
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('does not treat an unacknowledged cancellation as proof of no run', async () => {
  mocks.query.upsert.mockResolvedValueOnce({ error: { code: 'unavailable' } });
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(false);
  expect(mocks.query.maybeSingle).not.toHaveBeenCalled();
  expect(mocks.settle).not.toHaveBeenCalled();
});
