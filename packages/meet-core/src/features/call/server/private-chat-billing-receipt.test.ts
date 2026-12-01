import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const runs = vi.fn();
  const query = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    then: (
      resolve: (value: unknown) => void,
      reject: (reason: unknown) => void
    ) => Promise.resolve(runs()).then(resolve, reject),
    upsert: vi.fn(),
    maybeSingle: vi.fn(),
    rpc: vi.fn(),
  };
  return {
    query,
    runs,
    stage: vi.fn(),
    settle: vi.fn(),
    schema: vi.fn(() => query),
  };
});
vi.mock('server-only', () => ({}));
vi.mock('./room-chat-billing-receipt', () => ({
  stageMeetChatBilling: mocks.stage,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: mocks.schema }),
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  settleAiStudioRun: mocks.settle,
}));

import {
  confirmPrivateChatCharge,
  isPrivateChatLedgerTerminal,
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
  mocks.query.rpc.mockResolvedValue({ data: true, error: null });
  mocks.stage.mockResolvedValue(undefined);
});

it('replays only a recorded failed settlement for the exact receipt and actor', async () => {
  mocks.runs.mockResolvedValue({
    data: [
      {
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
    ],
  });
  mocks.settle.mockResolvedValue(undefined);
  await expect(isPrivateChatLedgerTerminal(receipt)).resolves.toBe(true);
  expect(mocks.query.eq.mock.calls).toEqual([
    ['actor_id', 'viewer'],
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
])(
  'leaves a %s run alone without eligible failure evidence',
  async (status, metadata) => {
    mocks.runs.mockResolvedValue({
      data: [{ id: 'billing-run', status, reserved_credits: 20, metadata }],
    });
    await expect(isPrivateChatLedgerTerminal(receipt)).resolves.toBe(false);
    expect(mocks.settle).not.toHaveBeenCalled();
  }
);

it('keeps a failed settlement uncertain while the ledger is unavailable', async () => {
  mocks.runs.mockResolvedValue({
    data: [
      {
        id: 'billing-run',
        status: 'reserved',
        reserved_credits: 20,
        metadata: { meet_failed_settlement: { actualCredits: 0 } },
      },
    ],
  });
  mocks.settle.mockRejectedValue(new Error('ledger unavailable'));
  await expect(isPrivateChatLedgerTerminal(receipt)).rejects.toThrow(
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
const ledgerRow = (
  status: string,
  billedCredits = status === 'succeeded' ? 12 : 0
) => ({
  data: {
    status,
    billed_credits: billedCredits,
    reserved_credits: 20,
    metadata: { provider_dispatched: true },
  },
});

it('replays a staged success after the first settlement fails without losing the answer reference', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('reserved'))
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

const requestId = privateChatBillingRequestId(
  receipt.meetingId,
  receipt.userId,
  receipt.requestId
);
const candidateIds = [
  requestId,
  `${requestId}:attempt-0`,
  `${requestId}:attempt-1`,
];
const routedRuns = (status: string) => ({
  data: candidateIds.map((id, index) => ({
    id: index === 1 ? 'billing-run' : `cancelled-${index}`,
    status: index === 1 ? status : 'aborted',
    request_id: id,
    idempotency_key: id,
    error_class: 'private_chat_unstaged',
  })),
});

it('leaves an active unstaged hold with the ledger', async () => {
  mocks.runs.mockResolvedValueOnce(routedRuns('reserved'));
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(
    'pending'
  );
  expect(mocks.query.eq).toHaveBeenCalledWith('actor_id', receipt.userId);
  expect(mocks.query.in).toHaveBeenCalledWith('request_id', candidateIds);
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('accepts a staged receipt settled by the database trigger without calling the RPC', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce(ledgerRow('reserved'))
    .mockResolvedValueOnce(ledgerRow('succeeded'));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  expect(mocks.stage).toHaveBeenCalledOnce();
  expect(JSON.stringify(mocks.stage.mock.calls)).not.toContain(prepared.answer);
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('fences the original request and both model candidates before rotating the receipt', async () => {
  mocks.runs.mockResolvedValueOnce(routedRuns('aborted'));
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(
    'reclaim'
  );
  expect(mocks.query.upsert).toHaveBeenCalledExactlyOnceWith(
    candidateIds.map((id) =>
      expect.objectContaining({
        actor_id: receipt.userId,
        ws_id: receipt.workspaceId,
        request_id: id,
        idempotency_key: id,
        status: 'aborted',
      })
    ),
    { onConflict: 'request_id', ignoreDuplicates: true }
  );
  expect(mocks.query.upsert).toHaveBeenCalledBefore(mocks.runs);
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('does not treat an unacknowledged cancellation as proof of no run', async () => {
  mocks.query.upsert.mockResolvedValueOnce({ error: { code: 'unavailable' } });
  await expect(releaseUnstagedPrivateChatHold(receipt)).resolves.toBe(
    'pending'
  );
  expect(mocks.runs).not.toHaveBeenCalled();
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('uses the original JSON settlement RPC when the run has no durable dispatch marker', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce({
      data: { status: 'reserved', reserved_credits: 20 },
    })
    .mockResolvedValueOnce(ledgerRow('succeeded'));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  expect(mocks.stage).not.toHaveBeenCalled();
  expect(mocks.settle).toHaveBeenCalledOnce();
});

it('treats a paid terminal run without an answer as complete without charging again', async () => {
  mocks.runs.mockResolvedValue({ data: [ledgerRow('succeeded').data] });
  await expect(isPrivateChatLedgerTerminal(receipt)).resolves.toBe(true);
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('withholds a staged answer when a terminal success has zero billed credits', async () => {
  mocks.query.maybeSingle.mockResolvedValueOnce(ledgerRow('succeeded', 0));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('failed');
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('confirms a paid replay for the exact broker candidate IDs after a payer change', async () => {
  mocks.runs.mockResolvedValueOnce({
    data: [
      { status: 'failed', billed_credits: 0 },
      { status: 'succeeded', billed_credits: 7 },
    ],
  });
  await expect(
    confirmPrivateChatCharge({
      requestId,
      userId: receipt.userId,
      workspaceId: receipt.workspaceId,
      replay: true,
    })
  ).resolves.toBe('charged');
  expect(mocks.query.in).toHaveBeenCalledWith('request_id', candidateIds);
  expect(mocks.query.eq.mock.calls).toEqual([
    ['actor_id', receipt.userId],
    ['feature', 'chat'],
  ]);
});

const workspaceKeyMetadata = {
  app: 'meet',
  credentialSource: 'workspace',
  billing: 'byok',
  provider_dispatched: true,
};

it('skips credit receipt staging and settles dispatched workspace-key runs directly', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce({
      data: {
        status: 'running',
        reserved_credits: 0,
        billed_credits: 0,
        metadata: workspaceKeyMetadata,
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        status: 'succeeded',
        reserved_credits: 0,
        billed_credits: 0,
        metadata: workspaceKeyMetadata,
      },
      error: null,
    });
  await expect(
    reconcilePrivateChatFinalization(receipt, {
      ...prepared,
      actualCredits: 0,
    })
  ).resolves.toBe('succeeded');
  expect(mocks.stage).not.toHaveBeenCalled();
  expect(mocks.settle).not.toHaveBeenCalled();
  expect(mocks.query.rpc).toHaveBeenCalledWith(
    'settle_meet_workspace_key_run',
    expect.objectContaining({ p_run_id: prepared.runId, p_status: 'succeeded' })
  );
});

it('preserves existing run metadata when staging credit-funded private settlements', async () => {
  mocks.query.maybeSingle
    .mockResolvedValueOnce({
      data: {
        status: 'reserved',
        reserved_credits: 20,
        billed_credits: 0,
        metadata: {
          app: 'meet',
          credentialSource: 'platform',
          provider_dispatched: true,
        },
      },
      error: null,
    })
    .mockResolvedValueOnce(ledgerRow('succeeded'));
  await expect(
    reconcilePrivateChatFinalization(receipt, prepared)
  ).resolves.toBe('succeeded');
  expect(mocks.stage).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId: receipt.workspaceId }),
    expect.objectContaining({
      metadata: expect.objectContaining({
        app: 'meet',
        credentialSource: 'platform',
        provider_dispatched: true,
        usage_source: prepared.usageSource,
      }),
    })
  );
});

it('confirms succeeded workspace-key runs as charged and failed ones as uncharged', async () => {
  mocks.query.maybeSingle.mockResolvedValueOnce({
    data: {
      status: 'succeeded',
      billed_credits: 0,
      metadata: workspaceKeyMetadata,
    },
    error: null,
  });
  await expect(
    confirmPrivateChatCharge({
      runId: 'byok-run',
      requestId,
      userId: receipt.userId,
      workspaceId: receipt.workspaceId,
    })
  ).resolves.toBe('charged');

  mocks.query.maybeSingle.mockResolvedValueOnce({
    data: {
      status: 'failed',
      billed_credits: 0,
      metadata: workspaceKeyMetadata,
    },
    error: null,
  });
  await expect(
    confirmPrivateChatCharge({
      runId: 'byok-run',
      requestId,
      userId: receipt.userId,
      workspaceId: receipt.workspaceId,
    })
  ).resolves.toBe('uncharged');
});
