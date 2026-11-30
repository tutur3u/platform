import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  PERSONAL_CHAT_STAGING_MS,
  type PersonalChatReceipts,
  personalChatReceipt,
  personalChatReceiptCommand,
} from '../../../../../realtime/src/meet/personal-chat-receipts';

const f = vi.hoisted(() => ({
  answer: vi.fn(),
  check: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
  step: vi.fn(),
  price: vi.fn(),
  service: vi.fn(),
  app: 'meet' as 'meet' | 'parley',
}));
vi.mock('server-only', () => ({}));
vi.mock('../../../runtime', () => ({
  get MEETING_APP() {
    return f.app;
  },
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: f.begin,
  settleAiStudioRun: f.settle,
  recordAiStudioRunStep: f.step,
  calculateAiStudioUsageCost: f.price,
}));
vi.mock('../../live-assistant/server/meet-ai-credential-context', () => ({
  meetAiCredentialContext: async (key?: string) => ({
    broker: null,
    brokerPolicy: 'legacy-env',
    environmentKey: () => key ?? 'fixture',
  }),
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: async (meeting: { ws_id: string }) => ({
    workspaceId: meeting.ws_id,
    models: {},
  }),
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [
    { id: 'google/test', providerModelId: 'gemini-3.1-flash-lite' },
  ],
}));
vi.mock('./room-service', () => ({
  personalWorkspace: vi.fn(() => {
    throw new Error('Unexpected Personal workspace lookup');
  }),
  callRoomService: f.service,
}));
vi.mock('./chat-model', () => ({
  getMeetChatModel: async () => ({
    id: 'google/test',
    providerModelId: 'gemini-3.1-flash-lite',
  }),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.check,
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: async () => 1024,
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: f.answer }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { answerPersonalMeetChat } from './personal-assistant';
import { requestPersonalMeetChat } from './personal-chat-request';
import { MeetCallAccessError } from '../lib/call-access';

const meeting = {
  id: '1f93de4c-aa24-4567-a9f7-cadb0123b8df',
  ws_id: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
};
const requester = { userId: 'requester', meeting };

const input = {
  question: 'Synthetic private question',
  timezone: 'UTC',
  history: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  f.app = 'meet';
  f.settle.mockResolvedValue(undefined);
  f.step.mockResolvedValue(undefined);
  f.answer.mockResolvedValue({
    text: 'Private reply',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  f.check.mockResolvedValue({
    allowed: true,
    remainingCredits: 100,
    maxOutputTokens: 1024,
  });
  f.price.mockResolvedValue({ billedCredits: 30, providerCostUsd: 0.003 });
  f.begin.mockResolvedValue({ runId: 'run', reservationId: 'hold' });
});
it('charges the host workspace through AI Hub and never publishes private context', async () => {
  expect(await answerPersonalMeetChat(requester, input)).toEqual({
    text: 'Private reply',
  });
  expect(f.service).not.toHaveBeenCalled();
  expect(f.answer.mock.calls[0]?.at(-1)).toEqual({
    audience: 'private',
    provider: {
      apiKey: 'fixture',
      fetch: expect.any(Function),
      signal: expect.any(AbortSignal),
    },
    allowSearch: true,
    onStreamFailure: expect.any(Function),
    inputTokenBudget: expect.any(Number),
  });
  expect(f.begin).toHaveBeenCalledWith(
    expect.objectContaining({
      actorId: 'requester',
      workspaceId: meeting.ws_id,
      metadata: expect.objectContaining({
        app: 'meet',
        source: 'meet_mira_personal',
        meetingId: meeting.id,
      }),
      rejectExisting: true,
    })
  );
  expect(JSON.stringify(f.begin.mock.calls)).not.toContain(input.question);
  expect(f.begin.mock.invocationCallOrder[0]).toBeLessThan(
    f.answer.mock.invocationCallOrder[0]!
  );
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: 'run',
      actualCredits: 30,
      inputTokens: 10,
      outputTokens: 20,
      status: 'succeeded',
    })
  );
});
it('never runs a provider without quota', async () => {
  f.check.mockResolvedValue({ allowed: false });
  await expect(answerPersonalMeetChat(requester, input)).rejects.toThrow(
    'AI credits unavailable'
  );
  expect(f.answer).not.toHaveBeenCalled();
});
it('rejects a concurrent request when the atomic reservation consumes the available quota', async () => {
  f.begin
    .mockResolvedValueOnce({ runId: 'run', reservationId: 'hold' })
    .mockRejectedValueOnce(new Error('quota reserved'));
  const results = await Promise.allSettled([
    answerPersonalMeetChat(requester, input),
    answerPersonalMeetChat(requester, input),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([
    'fulfilled',
    'rejected',
  ]);
  expect(f.answer).toHaveBeenCalledOnce();
});
it('settles against its own hold near quota and disables unaffordable optional search', async () => {
  f.check.mockResolvedValue({
    allowed: true,
    remainingCredits: 30,
    maxOutputTokens: 1024,
  });
  expect(await answerPersonalMeetChat(requester, input)).toHaveProperty('text');
  expect(f.begin.mock.calls[0]![0].reservedCredits).toBe(30);
  expect(f.answer.mock.calls[0]?.at(-1).allowSearch).toBe(false);
  expect(f.settle.mock.calls[0]![0].actualCredits).toBe(30);
});
it('reserves a bounded search budget but settles only actual query usage', async () => {
  f.answer.mockResolvedValueOnce({
    text: 'Grounded reply',
    searchCount: 3,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  await answerPersonalMeetChat(requester, input);
  expect(f.begin.mock.calls[0]![0].reservedCredits).toBe(60);
  expect(f.price).toHaveBeenCalledWith(
    expect.objectContaining({ searchCount: 3, inputTokens: 10 })
  );
  expect(f.settle.mock.calls[0]![0].metadata.search_count).toBe(3);
});
it('releases the reservation on provider failure without inventing usage', async () => {
  f.answer.mockRejectedValueOnce(new Error('provider unavailable'));
  await expect(answerPersonalMeetChat(requester, input)).rejects.toMatchObject({
    status: 503,
    code: 'model_unavailable',
  });
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'failed', actualCredits: 0 })
  );
});
it('retries settlement with the same run without regenerating or double billing', async () => {
  f.settle
    .mockRejectedValueOnce(new Error('transport'))
    .mockResolvedValue(undefined);
  await answerPersonalMeetChat(requester, input);
  expect(f.answer).toHaveBeenCalledOnce();
  expect(f.settle.mock.calls.map(([call]) => call.runId)).toEqual([
    'run',
    'run',
  ]);
});
it('captures the reserved hold once for unknown usage and withholds the output', async () => {
  f.answer.mockResolvedValueOnce({
    text: 'answer',
    searchCount: 0,
    usage: { available: false },
  });
  const requestId = crypto.randomUUID();
  await expect(
    answerPersonalMeetChat(requester, { ...input, requestId })
  ).rejects.toMatchObject({
    status: 503,
    code: 'MIRA_PRIVATE_BILLING_FAILED',
    aiBillingSettled: true,
  });
  const billingRequestId = `meet-private:${meeting.id}:${requester.userId}:${requestId}:attempt-0`;
  expect(f.begin).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      requestId: billingRequestId,
      idempotencyKey: billingRequestId,
    })
  );
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      status: 'failed',
      metadata: expect.objectContaining({ usage_source: 'unpriced_partial' }),
    })
  );
  expect(f.settle.mock.calls[0]![0].actualCredits).toBeGreaterThan(0);
});
it('settles the same hold in the finalizer when pricing is unavailable', async () => {
  f.price
    .mockResolvedValueOnce({ billedCredits: 30, providerCostUsd: 0.003 })
    .mockResolvedValueOnce({ billedCredits: 30, providerCostUsd: 0.003 })
    .mockRejectedValue(new Error('pricing offline'));
  await expect(answerPersonalMeetChat(requester, input)).rejects.toMatchObject({
    status: 503,
    code: 'MIRA_PRIVATE_BILLING_FAILED',
    aiBillingSettled: true,
  });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'run',
      status: 'failed',
      actualCredits: f.begin.mock.calls[0]![0].reservedCredits,
    })
  );
});

it('fences fresh retries when failed-run settlement stays uncertain', async () => {
  f.answer.mockRejectedValueOnce(new Error('provider unavailable'));
  f.settle.mockRejectedValue(new Error('settlement offline'));
  const result = await answerPersonalMeetChat(requester, input).catch(
    (error) => error
  );
  expect(result).toMatchObject({
    status: 503,
    code: 'MIRA_PRIVATE_SETTLEMENT_PENDING',
  });
  expect(result).not.toHaveProperty('aiBillingSettled');
  expect(f.answer).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledTimes(3);
  for (const [attempt] of f.settle.mock.calls)
    expect(attempt).toEqual(f.settle.mock.calls[0]![0]);
});

it.each([
  ['stop', 502, 'MIRA_PRIVATE_PROVIDER_FAILED'],
  ['length', 422, 'MIRA_PRIVATE_OUTPUT_LIMIT'],
  ['content-filter', 422, 'MIRA_PRIVATE_CONTENT_FILTERED'],
])(
  'accounts for an empty %s response before returning its cause',
  async (finishReason, status, code) => {
    f.answer.mockResolvedValueOnce({
      text: '',
      finishReason,
      searchCount: 0,
      usage: { available: true, inputTokens: 10, outputTokens: 20 },
    });
    await expect(
      answerPersonalMeetChat(requester, input)
    ).rejects.toMatchObject({ status, code });
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 30, status: 'failed' })
    );
    expect(f.service).not.toHaveBeenCalled();
  }
);
it('attributes Parley runs and disables public search regardless of available credits', async () => {
  f.app = 'parley';
  await answerPersonalMeetChat(requester, input);
  expect(f.answer.mock.calls[0]?.at(-1).allowSearch).toBe(false);
  expect(f.begin.mock.calls[0]![0].metadata).toMatchObject({
    app: 'parley',
    source: 'parley_mira_personal',
    meetingId: meeting.id,
  });
});

it('returns a paid answer when only optional step recording is unavailable', async () => {
  f.step.mockRejectedValueOnce(new Error('step transport'));
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect(await answerPersonalMeetChat(requester, input)).toHaveProperty(
      'text'
    );
    expect(f.settle).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalledOnce();
  } finally {
    warning.mockRestore();
  }
});
it.each(['verified-staff', 'member-in-another-workspace'])(
  'checks the meeting workspace model and balance and debits it for %s',
  async (userId) => {
    await answerPersonalMeetChat({ userId, meeting }, input, {
      apiKey: 'synthetic',
      checkConsent: async () => {},
    });
    expect(f.check).toHaveBeenCalledWith(
      meeting.ws_id,
      'google/test',
      'chat',
      expect.objectContaining({ userId })
    );
    expect(f.begin).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actorId: userId,
        workspaceId: meeting.ws_id,
      })
    );
  }
);

it('registers credit-backed search with a fresh consent check for the private provider', async () => {
  const question = 'Cho tôi bài văn mẫu lão hạc';
  const checkConsent = vi.fn(async () => {});
  f.answer.mockResolvedValueOnce({
    text: 'Trong truyện Lão Hạc…',
    finishReason: 'stop',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  await expect(
    answerPersonalMeetChat(
      requester,
      { ...input, question },
      {
        apiKey: 'synthetic',
        checkConsent,
      }
    )
  ).resolves.toEqual({ text: 'Trong truyện Lão Hạc…' });
  expect(checkConsent).toHaveBeenCalledOnce();
  expect(f.answer.mock.calls[0]?.[2]).toBe(question);
  expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
    audience: 'private',
    allowSearch: true,
    beforeSearch: checkConsent,
  });
});

it('reports provider throttling and settles the hold without claiming usage', async () => {
  f.answer.mockRejectedValueOnce(
    new MeetAiGenerationError('quota_exceeded', 429)
  );
  await expect(answerPersonalMeetChat(requester, input)).rejects.toMatchObject({
    status: 429,
    code: 'rate_limited',
  });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ actualCredits: 0, status: 'failed' })
  );
});

it('reports insufficient reservation credits without calling the provider', async () => {
  f.begin.mockRejectedValueOnce(
    new AiStudioError('Insufficient', {
      code: 'insufficient_credits',
      status: 402,
    })
  );
  await expect(answerPersonalMeetChat(requester, input)).rejects.toMatchObject({
    status: 402,
    code: 'MIRA_CREDITS_UNAVAILABLE',
  });
  expect(f.answer).not.toHaveBeenCalled();
});

it('holds the original receipt when finalization staging fails before any settlement call', async () => {
  const stage = vi
    .fn()
    .mockRejectedValue(new Error('room storage unavailable'));
  await expect(
    answerPersonalMeetChat(requester, input, undefined, stage)
  ).rejects.toMatchObject({
    status: 503,
    code: 'MIRA_PRIVATE_SETTLEMENT_PENDING',
  });
  expect(stage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'run',
      status: 'succeeded',
      actualCredits: 30,
    }),
    'Private reply',
    expect.objectContaining({ index: 0, payerWorkspaceId: meeting.ws_id })
  );
  expect(f.settle).not.toHaveBeenCalled();
  expect(f.step).not.toHaveBeenCalled();
});

it.each([true, false])(
  'settles the original run after a later failure with known grounding usage (%s)',
  async (known) => {
    f.answer.mockImplementationOnce(async (...args) => {
      args.at(-1).onStreamFailure({
        costUsd: known ? 0.003 : null,
        searchCount: known ? 1 : 0,
        usage: { available: known, inputTokens: 100, outputTokens: 20 },
      });
      throw new Error('later generation failed');
    });
    f.price
      .mockResolvedValueOnce({ billedCredits: 40, providerCostUsd: 0.004 })
      .mockResolvedValueOnce({ billedCredits: 20, providerCostUsd: 0.002 })
      .mockResolvedValueOnce({ billedCredits: 7, providerCostUsd: 0.0007 });
    const finalize = vi.fn(async () => 'failed' as const);
    await expect(
      answerPersonalMeetChat(
        requester,
        input,
        {
          apiKey: 'mock',
          checkConsent: vi.fn(async () => {}),
        },
        finalize
      )
    ).rejects.toMatchObject({ code: 'model_unavailable' });
    expect(f.begin).toHaveBeenCalledOnce();
    expect(finalize).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        runId: 'run',
        status: 'failed',
        actualCredits: known ? 7 : 60,
      }),
      undefined,
      { index: 0, payerWorkspaceId: meeting.ws_id }
    );
    if (known)
      expect(f.price).toHaveBeenLastCalledWith(
        expect.objectContaining({
          inputTokens: 100,
          outputTokens: 20,
          searchCount: 1,
        })
      );
    expect(f.settle).not.toHaveBeenCalled();
  }
);
it('settles once against the hold if an aborted model started work without usage', async () => {
  const cancelled = new AbortController();
  f.answer.mockImplementationOnce(async (...args) => {
    const options = args.at(-1);
    cancelled.abort();
    options.onStreamFailure({
      costUsd: null,
      searchCount: 0,
      usage: { available: false, inputTokens: 0, outputTokens: 0 },
    });
    options.signal.throwIfAborted();
  });
  await expect(
    answerPersonalMeetChat(requester, input, {
      apiKey: 'synthetic',
      checkConsent: async () => {},
      signal: cancelled.signal,
    })
  ).rejects.toMatchObject({ code: 'MIRA_PRIVATE_PROVIDER_FAILED' });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 'failed', actualCredits: 60 })
  );
});

it('holds the original receipt when finalization staging fails before any settlement call', async () => {
  const stage = vi
    .fn()
    .mockRejectedValue(new Error('room storage unavailable'));
  await expect(
    answerPersonalMeetChat(requester, input, undefined, stage)
  ).rejects.toMatchObject({
    status: 503,
    code: 'MIRA_PRIVATE_SETTLEMENT_PENDING',
  });
  expect(stage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'run',
      status: 'succeeded',
      actualCredits: 30,
    }),
    'Private reply'
  );
  expect(f.settle).not.toHaveBeenCalled();
  expect(f.step).not.toHaveBeenCalled();
});

it('settles legacy JSON before saving with a room that does not implement finalization', async () => {
  const access = {
    user: { id: requester.userId },
    meeting,
  } as Parameters<typeof requestPersonalMeetChat>[0];
  const requestId = 'legacy-request';
  f.service.mockImplementation(async (_access, command) => {
    if (command.action === 'personal.begin') return { started: true };
    if (command.action === 'personal.finish') {
      expect(f.settle).toHaveBeenCalledOnce();
      return { ok: true };
    }
    throw new Error(`Unsupported old-room action ${command.action}`);
  });
  await expect(
    requestPersonalMeetChat(access, { ...input, requestId, startedAt: 0 })
  ).resolves.toEqual({ text: 'Private reply' });
  expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
    'personal.begin',
    'personal.finish',
  ]);
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'run',
      status: 'succeeded',
      actualCredits: 30,
    })
  );
  expect(f.service).toHaveBeenLastCalledWith(access, {
    action: 'personal.finish',
    id: requestId,
    text: 'Private reply',
  });
});

it('finishes and replays a paid JSON answer after a same-ID retry crosses the staging window', async () => {
  const access = {
    user: { id: requester.userId },
    meeting,
  } as Parameters<typeof requestPersonalMeetChat>[0];
  let now = 1_000;
  let receipts: PersonalChatReceipts | undefined;
  f.service.mockImplementation(async (_access, command: unknown) => {
    const result = personalChatReceipt(
      receipts,
      requester.userId,
      personalChatReceiptCommand.parse(command),
      now
    );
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
  f.answer.mockReturnValueOnce(billableAnswer.promise);
  const turn = { ...input, requestId: crypto.randomUUID(), startedAt: now };
  const original = requestPersonalMeetChat(access, turn);
  await vi.waitFor(() => expect(f.answer).toHaveBeenCalledOnce());

  now += PERSONAL_CHAT_STAGING_MS + 1;
  await expect(requestPersonalMeetChat(access, turn)).rejects.toMatchObject({
    code: 'MIRA_PRIVATE_REQUEST_PENDING',
  });
  expect(f.settle).not.toHaveBeenCalled();

  billableAnswer.resolve({
    text: 'Paid answer',
    searchCount: 0,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  await expect(original).resolves.toEqual({ text: 'Paid answer' });
  await expect(requestPersonalMeetChat(access, turn)).resolves.toEqual({
    text: 'Paid answer',
  });
  expect(f.answer).toHaveBeenCalledOnce();
  expect(f.begin).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId: 'run',
      status: 'succeeded',
      actualCredits: 30,
    })
  );
  expect(f.service.mock.calls.map(([, command]) => command.action)).toEqual([
    'personal.begin',
    'personal.begin',
    'personal.finish',
    'personal.begin',
  ]);
});
