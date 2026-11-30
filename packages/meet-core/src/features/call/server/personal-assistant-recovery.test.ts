import { expect, it, vi } from 'vitest';
import {
  PERSONAL_CHAT_STAGING_MS,
  type PersonalChatReceipts,
  personalChatReceipt,
  personalChatReceiptCommand,
} from '../../../../../realtime/src/meet/personal-chat-receipts';
import {
  f,
  input,
  meeting,
  MeetCallAccessError,
  requester,
  requestPersonalMeetChat,
} from './personal-assistant.fixtures';

it.each([true, false])(
  'serves legacy JSON during rollout (missing RPC: %s)',
  async (missingRpc) => {
    const access = { user: { id: requester.userId }, meeting } as Parameters<
      typeof requestPersonalMeetChat
    >[0];
    f.capabilityMissing = missingRpc;
    f.service
      .mockResolvedValueOnce({
        started: true,
        supportsFinalization: missingRpc,
      })
      .mockResolvedValueOnce({ ok: true });
    const turn = { ...input, requestId: 'legacy-request', startedAt: 0 };
    await expect(requestPersonalMeetChat(access, turn)).resolves.toEqual({
      text: 'Private reply',
    });
    expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
      'personal.begin',
      'personal.finish',
    ]);
    expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
      allowSearch: true,
      usageCheckpoint: missingRpc
        ? undefined
        : expect.objectContaining({ beforeDispatch: expect.any(Function) }),
    });
    expect(f.settle).toHaveBeenCalledOnce();
    expect(f.checkpoint).not.toHaveBeenCalled();
  }
);

it.each([true, false])(
  'delivers an already charged staged private answer (streamed: %s)',
  async (streamed) => {
    const access = { user: { id: requester.userId }, meeting } as Parameters<
      typeof requestPersonalMeetChat
    >[0];
    const turn = { ...input, requestId: crypto.randomUUID(), startedAt: 0 };
    f.ledger.status = 'failed';
    f.ledger.billedCredits = 40;
    f.service
      .mockResolvedValueOnce({
        finalization: {
          runId: '52139e7d-859a-41c6-b3ae-90538145eded',
          status: 'succeeded',
          answer: 'Recovered paid answer',
          usageSource: 'provider',
          actualCredits: 30,
        },
      })
      .mockResolvedValueOnce({ ok: true });
    const provider = streamed
      ? { apiKey: 'mock', stream: {} as never, checkConsent: async () => {} }
      : undefined;
    await expect(
      requestPersonalMeetChat(access, turn, provider)
    ).resolves.toEqual({ text: 'Recovered paid answer' });
    expect(f.service).toHaveBeenLastCalledWith(access, {
      action: 'personal.finish',
      id: turn.requestId,
      text: 'Recovered paid answer',
    });
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.answer).not.toHaveBeenCalled();
  }
);

it('recovers a staged paid JSON answer after overlapping retry and finish storage failure', async () => {
  const access = {
    user: { id: requester.userId },
    meeting,
  } as Parameters<typeof requestPersonalMeetChat>[0];
  let now = 1_000;
  let receipts: PersonalChatReceipts | undefined;
  let finishUnavailable = true;
  const runId = '52139e7d-859a-41c6-b3ae-90538145eded';
  f.begin.mockResolvedValueOnce({ runId, reservationId: 'hold' });
  f.service.mockImplementation(async (_access, command: unknown) => {
    const parsed = personalChatReceiptCommand.parse(command);
    if (parsed.action === 'personal.finish' && finishUnavailable)
      throw new Error('room storage unavailable');
    const result = personalChatReceipt(receipts, requester.userId, parsed, now);
    receipts = result.receipts;
    if (result.status) {
      const { error, code } = result.body as { error: string; code?: string };
      throw new MeetCallAccessError(result.status, error, code);
    }
    return result.body;
  });
  const billableAnswer = Promise.withResolvers<{
    text: string;
    searchCount: number;
    usage: { available: true; inputTokens: number; outputTokens: number };
  }>();
  f.answer.mockImplementationOnce(async (...args) => {
    const checkpoint = args.at(-1).usageCheckpoint;
    await checkpoint.beforeDispatch();
    const answer = await billableAnswer.promise;
    await checkpoint.observe({ ...answer, costUsd: 0.003 });
    return answer;
  });
  const turn = { ...input, requestId: crypto.randomUUID(), startedAt: now };
  const original = requestPersonalMeetChat(access, turn);
  await vi.waitFor(() =>
    expect(f.checkpoint).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_dispatched: true,
        meet_room_step_pending: true,
      })
    )
  );

  now += PERSONAL_CHAT_STAGING_MS + 1;
  await expect(requestPersonalMeetChat(access, turn)).rejects.toMatchObject({
    code: 'MIRA_PRIVATE_SETTLEMENT_PENDING',
  });
  expect(f.settle).not.toHaveBeenCalled();

  billableAnswer.resolve({
    text: 'Paid answer',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  await expect(original).resolves.toEqual({ text: 'Paid answer' });
  finishUnavailable = false;
  await expect(requestPersonalMeetChat(access, turn)).resolves.toEqual({
    text: 'Paid answer',
  });
  expect(f.answer).toHaveBeenCalledOnce();
  expect(f.begin).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId,
      status: 'succeeded',
      actualCredits: 30,
    })
  );
  expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
    'personal.begin',
    'personal.begin',
    'personal.stage',
    'personal.finish',
    'personal.finish',
    'personal.finish',
    'personal.begin',
    'personal.finish',
  ]);
});

it('reclaims the same JSON request after a crash before reservation', async () => {
  const access = { user: { id: requester.userId }, meeting } as Parameters<
    typeof requestPersonalMeetChat
  >[0];
  let now = 1_000;
  let receipts: PersonalChatReceipts | undefined;
  let lostClaim = true;
  const runId = '52139e7d-859a-41c6-b3ae-90538145eded';
  f.ledger.status = 'empty';
  f.begin.mockImplementationOnce(async () => {
    f.ledger.status = 'running';
    return { runId, reservationId: 'hold' };
  });
  f.service.mockImplementation(async (_access, command: unknown) => {
    const parsed = personalChatReceiptCommand.parse(command);
    const result = personalChatReceipt(receipts, requester.userId, parsed, now);
    receipts = result.receipts;
    if (lostClaim && parsed.action === 'personal.begin') {
      lostClaim = false;
      throw new Error('Worker died after claiming');
    }
    if (result.status)
      throw new Error('Unexpected receipt status: ' + result.status);
    return result.body;
  });
  const turn = { ...input, requestId: crypto.randomUUID(), startedAt: now };
  await expect(requestPersonalMeetChat(access, turn)).rejects.toThrow(
    'Worker died after claiming'
  );
  expect(f.begin).not.toHaveBeenCalled();
  now += PERSONAL_CHAT_STAGING_MS + 1;
  await expect(requestPersonalMeetChat(access, turn)).resolves.toEqual({
    text: 'Private reply',
  });
  const key = `meet-private:${meeting.id}:${requester.userId}:${turn.requestId}`;
  expect(f.claimFence).toHaveBeenCalledExactlyOnceWith(key);
  expect(f.begin).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      requestId: key + ':retry-1',
      idempotencyKey: key + ':retry-1',
    })
  );
  expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
    'personal.begin',
    'personal.begin',
    'personal.reclaim',
    'personal.stage',
    'personal.finish',
  ]);
  const actualMetering = await vi.importActual<
    typeof import('@tuturuuu/ai/studio/metering')
  >('@tuturuuu/ai/studio/metering');
  await expect(
    actualMetering.beginAiStudioRun({
      ...f.begin.mock.calls[0]?.[0],
      requestId: key,
      idempotencyKey: key,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    personalChatReceipt(
      receipts,
      requester.userId,
      {
        action: 'personal.finish',
        id: turn.requestId,
        text: 'Stale answer',
      },
      now
    ).status
  ).toBe(409);
  expect(f.settle).toHaveBeenCalledOnce();
});

it.each([true, false])(
  'withholds a fallback reply when expiry already refunded the hold (streamed: %s)',
  async (streamed) => {
    const access = { user: { id: requester.userId }, meeting } as Parameters<
      typeof requestPersonalMeetChat
    >[0];
    const turn = { ...input, requestId: crypto.randomUUID(), startedAt: 0 };
    f.capabilityMissing = true;
    f.service
      .mockResolvedValueOnce({ started: true, supportsFinalization: true })
      .mockResolvedValueOnce({ ok: true });
    f.answer.mockImplementationOnce(async (...args) => {
      expect(args.at(-1).usageCheckpoint).toBeUndefined();
      f.ledger.status = 'aborted';
      f.ledger.billedCredits = 0;
      return {
        text: 'Uncharged draft',
        searchCount: 0,
        usage: { available: true, inputTokens: 10, outputTokens: 20 },
      };
    });
    f.settle.mockResolvedValueOnce(undefined);
    const open = vi.fn();
    const provider = streamed
      ? {
          apiKey: 'mock',
          stream: { open } as never,
          checkConsent: async () => {},
        }
      : undefined;
    await expect(
      requestPersonalMeetChat(access, turn, provider)
    ).rejects.toMatchObject({
      code: 'MIRA_PRIVATE_BILLING_FAILED',
    });
    expect(open).not.toHaveBeenCalled();
    expect(f.settle).toHaveBeenCalledOnce();
    expect(f.service).toHaveBeenLastCalledWith(access, {
      action: 'personal.finish',
      id: turn.requestId,
    });
  }
);

it('checkpoints provider dispatch on the upgraded database with an old room', async () => {
  const access = { user: { id: requester.userId }, meeting } as Parameters<
    typeof requestPersonalMeetChat
  >[0];
  f.service
    .mockResolvedValueOnce({ started: true })
    .mockResolvedValueOnce({ ok: true });
  f.answer.mockImplementationOnce(async (...args) => {
    const tracker = args.at(-1).usageCheckpoint;
    await tracker.beforeDispatch();
    const result = {
      text: 'Paid answer',
      searchCount: 0,
      usage: { available: true, inputTokens: 10, outputTokens: 20 },
    };
    await tracker.observe(result);
    return result;
  });
  await expect(
    requestPersonalMeetChat(access, {
      ...input,
      requestId: crypto.randomUUID(),
      startedAt: 0,
    })
  ).resolves.toEqual({ text: 'Paid answer' });
  expect(f.checkpoint).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      provider_dispatched: true,
      meet_room_step_pending: true,
    })
  );
  expect(f.checkpoint).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      provider_dispatched: true,
      meet_room_step_pending: false,
    })
  );
  expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
    'personal.begin',
    'personal.finish',
  ]);
});

it('returns a terminal refusal for a charged legacy turn whose answer was never saved', async () => {
  const access = { user: { id: requester.userId }, meeting } as Parameters<
    typeof requestPersonalMeetChat
  >[0];
  f.ledger.status = 'succeeded';
  f.ledger.billedCredits = 30;
  f.service
    .mockRejectedValueOnce(
      new MeetCallAccessError(409, 'Pending', 'MIRA_PRIVATE_REQUEST_PENDING')
    )
    .mockResolvedValueOnce({ ok: true });
  await expect(
    requestPersonalMeetChat(access, {
      ...input,
      requestId: crypto.randomUUID(),
      startedAt: 0,
    })
  ).rejects.toMatchObject({
    code: 'MIRA_PRIVATE_REQUEST_FAILED',
    retryWithNewRequestId: true,
  });
  expect(f.answer).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
});

it('charges the hold for a nonempty provider response reported with zero billable usage', async () => {
  const access = { user: { id: requester.userId }, meeting } as Parameters<
    typeof requestPersonalMeetChat
  >[0];
  const turn = { ...input, requestId: crypto.randomUUID(), startedAt: 0 };
  f.begin.mockResolvedValueOnce({
    runId: '52139e7d-859a-41c6-b3ae-90538145eded',
    reservationId: 'hold',
  });
  f.service
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ok: true });
  f.price.mockImplementation(async ({ inputTokens, outputTokens }) => ({
    billedCredits: inputTokens === 0 && outputTokens === 0 ? 0 : 30,
    providerCostUsd: 0,
  }));
  f.answer.mockImplementationOnce(async (...args) => {
    const tracker = args.at(-1).usageCheckpoint;
    const answer = {
      text: 'Uncharged nonempty answer',
      searchCount: 0,
      usage: { available: true, inputTokens: 0, outputTokens: 0 },
    };
    await tracker.beforeDispatch();
    await tracker.observe(answer);
    return answer;
  });
  await expect(requestPersonalMeetChat(access, turn)).resolves.toEqual({
    text: 'Uncharged nonempty answer',
  });
  const staged = f.service.mock.calls.find(
    ([, command]) => command.action === 'personal.stage'
  )?.[1];
  expect(staged?.finalization).toMatchObject({
    status: 'succeeded',
    actualCredits: 60,
    usageSource: 'unpriced_partial',
  });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ actualCredits: 60 })
  );
  expect(f.checkpoint).toHaveBeenCalledWith(
    expect.objectContaining({ meet_room_step_pending: true })
  );
});

it('returns the staged answer when a retry tries to fail a receipt after the original settled', async () => {
  const access = { user: { id: requester.userId }, meeting } as Parameters<
    typeof requestPersonalMeetChat
  >[0];
  const turn = { ...input, requestId: crypto.randomUUID(), startedAt: 1_000 };
  let receipts: PersonalChatReceipts | undefined;
  let parkFirstTextFinish = true;
  const answer = Promise.withResolvers<{
    text: string;
    searchCount: number;
    usage: { available: true; inputTokens: number; outputTokens: number };
  }>();
  const retryObserved = Promise.withResolvers<void>();
  const resumeRetry = Promise.withResolvers<void>();
  const originalFinishedBilling = Promise.withResolvers<void>();
  const resumeOriginal = Promise.withResolvers<void>();
  f.begin.mockResolvedValueOnce({
    runId: '52139e7d-859a-41c6-b3ae-90538145eded',
    reservationId: 'hold',
  });
  f.answer.mockReturnValueOnce(answer.promise);
  f.service.mockImplementation(async (_access, command: unknown) => {
    const parsed = personalChatReceiptCommand.parse(command);
    if (
      parsed.action === 'personal.finish' &&
      parsed.text &&
      parkFirstTextFinish
    ) {
      parkFirstTextFinish = false;
      originalFinishedBilling.resolve();
      await resumeOriginal.promise;
    }
    const result = personalChatReceipt(
      receipts,
      requester.userId,
      parsed,
      1_000
    );
    receipts = result.receipts;
    if (result.status)
      throw new Error('Unexpected receipt status: ' + result.status);
    return result.body;
  });
  const original = requestPersonalMeetChat(access, turn);
  await vi.waitFor(() => expect(f.answer).toHaveBeenCalledOnce());
  f.beforeLedgerRead.mockImplementationOnce(() => {
    retryObserved.resolve();
    return resumeRetry.promise;
  });
  const retry = requestPersonalMeetChat(access, turn);
  await retryObserved.promise;
  answer.resolve({
    text: 'Paid answer',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  await originalFinishedBilling.promise;
  expect(f.settle).toHaveBeenCalledOnce();
  resumeRetry.resolve();
  await expect(retry).resolves.toEqual({ text: 'Paid answer' });
  resumeOriginal.resolve();
  await expect(original).resolves.toEqual({ text: 'Paid answer' });
  expect(f.settle).toHaveBeenCalledOnce();
  expect(
    f.service.mock.calls.some(
      ([, command]) =>
        command.action === 'personal.finish' && command.text === undefined
    )
  ).toBe(true);
});
