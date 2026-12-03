import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import { AiStudioError } from '@tuturuuu/ai/studio/errors';
import { expect, it, vi } from 'vitest';
import {
  answerPersonalMeetChat,
  f,
  input,
  meeting,
  requester,
} from './personal-assistant.fixtures';

it('charges the host workspace through AI Hub and never publishes private context', async () => {
  expect(await answerPersonalMeetChat(requester, input)).toEqual({
    text: 'Private reply',
  });
  expect(f.service).not.toHaveBeenCalled();
  expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
    audience: 'private',
    provider: {
      apiKey: 'fixture',
      fetch: expect.any(Function),
      signal: expect.any(AbortSignal),
    },
    allowSearch: false,
    onStreamFailure: expect.any(Function),
    usageCheckpoint: expect.objectContaining({
      beforeDispatch: expect.any(Function),
    }),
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
it('never searches and reserves no search budget, whatever the credits', async () => {
  f.check.mockResolvedValue({
    allowed: true,
    remainingCredits: 10_000,
    maxOutputTokens: 1024,
  });
  await answerPersonalMeetChat(requester, input);
  expect(f.answer.mock.calls[0]?.at(-1).allowSearch).toBe(false);
  expect(f.begin.mock.calls[0]![0].reservedCredits).toBe(30);
  expect(f.price.mock.calls.every(([call]) => !call.searchCount)).toBe(true);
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
    .mockImplementation(async ({ status, actualCredits }) => {
      f.ledger.status = status;
      f.ledger.billedCredits = actualCredits;
    });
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
    f.answer.mockImplementationOnce(async (...args) => {
      const checkpoint = args.at(-1).usageCheckpoint;
      const answer = {
        text: '',
        finishReason,
        searchCount: 0,
        usage: { available: true, inputTokens: 10, outputTokens: 20 },
      };
      await checkpoint.beforeDispatch();
      await checkpoint.observe(answer);
      return answer;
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

it('checks consent for the private provider and never registers search', async () => {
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
    allowSearch: false,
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
      const { usageCheckpoint, onStreamFailure } = args.at(-1);
      const observed = {
        costUsd: known ? 0.003 : null,
        searchCount: known ? 1 : 0,
        usage: { available: known, inputTokens: 100, outputTokens: 20 },
      };
      await usageCheckpoint.beforeDispatch();
      if (known) await usageCheckpoint.observe(observed);
      onStreamFailure(observed);
      throw new Error('later generation failed');
    });
    f.price
      .mockResolvedValueOnce({ billedCredits: 40, providerCostUsd: 0.004 })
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
        actualCredits: known ? 7 : 40,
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
  ).rejects.toMatchObject({ code: 'model_unavailable' });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 'failed', actualCredits: 30 })
  );
});

it('reserves grounding before generation and prices the reported queries in the same run', async () => {
  f.answer.mockResolvedValueOnce({
    text: 'Public event details',
    grounding: {
      sources: [],
      renderedContent: '<div>Search suggestions</div>',
    },
    searchCount: 2,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  f.price.mockImplementation(async ({ searchCount, inputTokens }) => ({
    billedCredits: inputTokens ? 30 + 5 * (searchCount ?? 0) : 50,
  }));
  await expect(
    answerPersonalMeetChat(requester, input, {
      checkConsent: vi.fn(),
      allowPublicSearch: async () => true,
    })
  ).resolves.toHaveProperty('grounding');
  expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
    automaticSearch: true,
    allowSearch: true,
  });
  expect(f.begin).toHaveBeenCalledWith(
    expect.objectContaining({
      reservedCredits: 80,
    })
  );
  expect(f.price).toHaveBeenCalledWith(
    expect.objectContaining({
      searchCount: 2,
      inputTokens: 10,
      outputTokens: 20,
    })
  );
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      actualCredits: 40,
      metadata: expect.objectContaining({ search_count: 2 }),
    })
  );
});

it('caps a grounded private answer at the same length as an ungrounded one', async () => {
  f.answer.mockResolvedValueOnce({
    text: 'g'.repeat(20000),
    grounding: { sources: [], renderedContent: '<div>Suggestions</div>' },
    searchCount: 1,
    usage: { available: true, inputTokens: 10, outputTokens: 20 },
  });
  const reply = await answerPersonalMeetChat(requester, input, {
    checkConsent: vi.fn(),
    allowPublicSearch: async () => true,
  });
  expect(reply.text).toHaveLength(16000);
  expect(reply).toHaveProperty('grounding');
});

it('withholds grounding when the meeting workspace switches Search off', async () => {
  f.allowsGoogleSearch.mockResolvedValue(false);
  await answerPersonalMeetChat(requester, input, {
    checkConsent: vi.fn(),
    allowPublicSearch: async () => true,
  });
  expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
    automaticSearch: false,
    allowSearch: false,
  });
  expect(f.price).not.toHaveBeenCalledWith(
    expect.objectContaining({ searchCount: 10 })
  );
});
