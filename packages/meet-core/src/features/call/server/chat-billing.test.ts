import { createServer, get } from 'node:http';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  begin: vi.fn(),
  settle: vi.fn(),
  step: vi.fn(),
  price: vi.fn(),
  privateRecovery: vi.fn(),
  checkpoint: vi.fn(),
  keyInsert: vi.fn(),
  keySettle: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('./private-chat-billing-receipt', { spy: true });
vi.mock('./room-chat-billing-receipt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./room-chat-billing-receipt')>()),
  privateChatRecoveryAvailable: f.privateRecovery,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query = {
      from: () => query,
      insert: f.keyInsert,
      update: f.checkpoint,
      eq: () => query,
      in: () => query,
      is: () => query,
      select: () => query,
      single: async () => ({ data: { id: 'key-run' } }),
      rpc: f.keySettle,
      maybeSingle: async () => ({
        data: { id: 'run', status: 'failed', billed_credits: 0 },
      }),
    };
    f.checkpoint.mockReturnValue(query);
    f.keyInsert.mockReturnValue(query);
    return { schema: () => query };
  },
}));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: f.begin,
  settleAiStudioRun: f.settle,
  recordAiStudioRunStep: f.step,
  calculateAiStudioUsageCost: f.price,
}));

import { MeetAiProviderAttemptError } from '../../live-assistant/server/meet-ai-provider-failure';
import { MeetCallAccessError } from '../lib/call-access';
import { confirmPrivateChatCharge } from './private-chat-billing-receipt';
import { streamAssistantResponse } from './assistant-stream';
import { billMeetChat, withObservedUsage } from './chat-billing';

const model = {
  id: 'google/gemini-3.1-flash-lite',
  providerModelId: 'gemini-3.1-flash-lite',
} as never;
const input = {
  userId: 'requester',
  workspaceId: 'billing-workspace',
  model,
  maxOutputTokens: 1024,
  inputBudget: 10000,
  remainingCredits: 1000,
  requestId: 'request',
  meetingId: 'meeting',
  allowSearch: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  f.privateRecovery.mockResolvedValue('ready');
  f.begin.mockResolvedValue({ runId: 'run', reservationId: 'hold' });
  f.settle.mockResolvedValue(undefined);
  f.step.mockResolvedValue(undefined);
  // The reservation estimate is 40 credits; measured usage costs 12.
  f.price.mockImplementation(async (cost: { inputTokens?: number }) =>
    cost.inputTokens === 10000
      ? { billedCredits: 40, providerCostUsd: 0.004 }
      : { billedCredits: 12, providerCostUsd: 0.0012 }
  );
});

const fail = (observed: Parameters<typeof withObservedUsage>[1]) =>
  billMeetChat(input, async () => {
    throw withObservedUsage(new Error('consent withdrawn'), observed);
  });

const measuredAnswer = {
  text: 'A report',
  costUsd: 0.0012,
  searchCount: 0,
  usage: { available: true as const, inputTokens: 200, outputTokens: 40 },
};

it('charges a result-gated run only after accepting its output', async () => {
  vi.mocked(confirmPrivateChatCharge).mockResolvedValue('charged');
  const acceptAnswer = vi.fn(async () => {
    expect(f.begin).toHaveBeenCalledOnce();
    expect(f.settle).not.toHaveBeenCalled();
  });
  await billMeetChat(
    { ...input, privateChat: true, acceptAnswer },
    async () => measuredAnswer
  );
  expect(acceptAnswer).toHaveBeenCalledWith(measuredAnswer.text);
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'succeeded', actualCredits: 12 })
  );
  expect(f.checkpoint).not.toHaveBeenCalled();
});

it('releases the full reservation when a generated result cannot be accepted', async () => {
  const refused = new MeetCallAccessError(409, 'finish refused');
  const acceptAnswer = vi.fn(async () => {
    throw refused;
  });
  await expect(
    billMeetChat(
      { ...input, privateChat: true, acceptAnswer },
      async () => measuredAnswer
    )
  ).rejects.toBe(refused);
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'failed', actualCredits: 0 })
  );
  expect(f.settle.mock.calls[0]?.[0]).not.toHaveProperty('providerCostUsd');
});

it('settles accepted workspace-key usage without a platform reservation', async () => {
  vi.mocked(confirmPrivateChatCharge).mockResolvedValue('charged');
  f.keySettle.mockResolvedValue({ data: true });
  const acceptAnswer = vi.fn(async () => {
    expect(f.keySettle).not.toHaveBeenCalled();
  });
  await billMeetChat(
    {
      ...input,
      privateChat: true,
      acceptAnswer,
      credential: {
        source: 'workspace',
        billing: 'byok',
        keyRef: 'workspace-key',
      } as NonNullable<Parameters<typeof billMeetChat>[0]['credential']>,
    },
    async () => measuredAnswer
  );
  expect(acceptAnswer).toHaveBeenCalledWith(measuredAnswer.text);
  expect(f.keyInsert).toHaveBeenCalledOnce();
  expect(f.begin).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
  expect(f.keySettle).toHaveBeenCalledWith(
    'settle_meet_workspace_key_run',
    expect.objectContaining({ p_run_id: 'key-run', p_status: 'succeeded' })
  );
  expect(f.step).toHaveBeenCalledWith(
    expect.objectContaining({ billedCredits: 0 })
  );
});

it('bills measured usage of answers received before a consent refusal', async () => {
  await expect(
    fail({
      costUsd: 0.0012,
      searchCount: 0,
      usage: { available: true, inputTokens: 200, outputTokens: 40 },
    })
  ).rejects.toThrow('consent withdrawn');
  expect(f.price).toHaveBeenLastCalledWith(
    expect.objectContaining({ inputTokens: 200, outputTokens: 40 })
  );
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: 'run',
      status: 'failed',
      actualCredits: 12,
      providerCostUsd: 0.0012,
      inputTokens: 200,
      outputTokens: 40,
      metadata: expect.objectContaining({ usage_source: 'observed_partial' }),
    })
  );
});

it('keeps the reserved hold when usage of a received answer is unknown', async () => {
  await expect(
    fail({
      costUsd: null,
      searchCount: 0,
      usage: { available: false, inputTokens: 0, outputTokens: 0 },
    })
  ).rejects.toThrow();
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      status: 'failed',
      actualCredits: 40,
      metadata: expect.objectContaining({ usage_source: 'unpriced_partial' }),
    })
  );
});

it('never bills more than the hold and bills nothing when no answer was received', async () => {
  f.price.mockImplementation(async (cost: { inputTokens?: number }) =>
    cost.inputTokens === 10000
      ? { billedCredits: 40, providerCostUsd: 0.004 }
      : { billedCredits: 90, providerCostUsd: 0.009 }
  );
  await expect(
    fail({
      costUsd: 0.009,
      searchCount: 0,
      usage: { available: true, inputTokens: 900, outputTokens: 90 },
    })
  ).rejects.toThrow();
  expect(f.settle).toHaveBeenLastCalledWith(
    expect.objectContaining({ actualCredits: 40 })
  );
  await expect(fail(null)).rejects.toThrow();
  expect(f.settle).toHaveBeenLastCalledWith(
    expect.objectContaining({
      actualCredits: 0,
      metadata: expect.objectContaining({ usage_source: 'unavailable' }),
    })
  );
});

it('settles an answer without measurable usage once, through the unpriced hold', async () => {
  await expect(
    billMeetChat(input, async () => ({
      text: 'Answer',
      costUsd: null,
      searchCount: 0,
      usage: { available: false, inputTokens: 0, outputTokens: 0 },
    }))
  ).rejects.toMatchObject({ status: 503 });
  expect(f.settle).toHaveBeenCalledTimes(1);
  expect(f.settle).toHaveBeenCalledWith(
    expect.objectContaining({
      runId: 'run',
      status: 'failed',
      actualCredits: 40,
      metadata: expect.objectContaining({ usage_source: 'unpriced_partial' }),
    })
  );
  expect(f.step).not.toHaveBeenCalled();
});

it('reports an unaffordable room Search before starting a text-only turn', async () => {
  const onSearchCreditsUnavailable = vi.fn();
  const generate = vi.fn(async () => {
    expect(onSearchCreditsUnavailable).toHaveBeenCalledOnce();
    expect(f.begin).toHaveBeenCalledBefore(onSearchCreditsUnavailable);
    throw new Error('stop after admission');
  });
  await expect(
    billMeetChat(
      {
        ...input,
        allowSearch: true,
        remainingCredits: 45,
        onSearchCreditsUnavailable,
      },
      generate
    )
  ).rejects.toThrow('stop after admission');
  expect(generate).toHaveBeenCalledExactlyOnceWith(false);
  expect(f.begin).toHaveBeenCalledWith(
    expect.objectContaining({ reservedCredits: 40 })
  );
});

it('settles known text usage when grounding was rejected without generation', async () => {
  const answer = {
    approvals: [],
    finishReason: 'stop' as const,
    privateResult: false,
    messages: [],
    text: 'Answer without grounding.',
    searchIssue: 'search_grounding_unavailable' as const,
    costUsd: 0.0012,
    searchCount: 0,
    usage: { available: true, inputTokens: 200, outputTokens: 40 },
  };
  await expect(
    billMeetChat({ ...input, allowSearch: true }, async () => answer)
  ).resolves.toBe(answer);
  expect(f.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 'succeeded', actualCredits: 12 })
  );
});

it('preserves an HTTP credit refusal when the reservation fails', async () => {
  f.begin.mockRejectedValueOnce(new Error('credit hold denied'));
  const generate = vi.fn();
  const response = await streamAssistantResponse(
    new Request('https://meet.example/assistant', {
      headers: { Accept: 'application/x-ndjson' },
    }),
    async (stream) => {
      await expect(
        billMeetChat({ ...input, onReserved: stream?.open }, generate)
      ).rejects.toThrow('credit hold denied');
      return Response.json({ code: 'out_of_credits' }, { status: 402 });
    },
    'room',
    () => {}
  );
  expect(response.status).toBe(402);
  await expect(response.json()).resolves.toEqual({ code: 'out_of_credits' });
  expect(generate).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
});

it.each([true, false])(
  'retains settlement after disconnect with known usage (%s)',
  async (known) => {
    const retained: Promise<void>[] = [];
    const response = await streamAssistantResponse(
      new Request('https://meet.example/assistant/personal', {
        headers: { Accept: 'application/x-ndjson' },
      }),
      async (stream) => {
        if (!stream) throw new Error('Missing stream');
        await expect(
          billMeetChat({ ...input, onReserved: stream.open }, async () => {
            expect(f.begin).toHaveBeenCalledExactlyOnceWith(
              expect.objectContaining({
                metadata: expect.objectContaining({
                  meet_stream_settlement: {
                    state: 'pending',
                    recovery: 'reservation_expiry',
                  },
                }),
              })
            );
            stream.emit({ type: 'token_delta', delta: 'Rated segment' });
            await new Promise<void>((resolve) => {
              stream.signal.addEventListener('abort', () => resolve(), {
                once: true,
              });
            });
            throw withObservedUsage(new Error('disconnected'), {
              costUsd: known ? 0.0012 : null,
              searchCount: 0,
              usage: {
                available: known,
                inputTokens: known ? 200 : 0,
                outputTokens: known ? 40 : 0,
              },
            });
          })
        ).rejects.toThrow('disconnected');
        return Response.json(
          { code: 'temporary_error_retry' },
          { status: 503 }
        );
      },
      'private',
      (work) => retained.push(work)
    );
    const server = createServer((_req, res) => {
      const reader = response.body!.getReader();
      res.once('close', () => {
        void reader.cancel();
      });
      void (async () => {
        const { value } = await reader.read();
        res.write(value);
      })();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing listener');
      const event = await new Promise<string>((resolve, reject) => {
        const client = get(`http://127.0.0.1:${address.port}`, (reply) => {
          reply.once('data', (data: Buffer) => {
            resolve(data.toString());
            client.destroy();
          });
        });
        client.once('error', reject);
      });
      expect(JSON.parse(event)).toEqual({
        type: 'token_delta',
        delta: 'Rated segment',
      });
      await Promise.all(retained);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(retained).toHaveLength(1);
    await Promise.all(retained);
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        runId: 'run',
        status: 'failed',
        actualCredits: known ? 12 : 40,
        metadata: expect.objectContaining({
          meet_stream_settlement: { state: 'finalized' },
        }),
      })
    );
  }
);

it.each([true, false])(
  'refuses Private Mira before reservation when recovery is unavailable (streamed: %s)',
  async (streamed) => {
    f.privateRecovery.mockResolvedValue('unavailable');
    const onReserved = vi.fn();
    const generate = vi.fn();
    await expect(
      billMeetChat(
        { ...input, privateChat: true, ...(streamed ? { onReserved } : {}) },
        generate
      )
    ).rejects.toThrow(
      'Private Mira billing recovery is temporarily unavailable'
    );
    expect(f.begin).not.toHaveBeenCalled();
    expect(onReserved).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  }
);

it('matches expiry and charges the full hold for an open dispatched step with partial raw usage', async () => {
  const sample = {
    costUsd: 0.0012,
    searchCount: 0,
    usage: { available: true, inputTokens: 200, outputTokens: 40 },
  };
  const finalizeChat = vi.fn(async () => 'failed' as const);
  await expect(
    billMeetChat(
      { ...input, privateChat: true, finalizeChat },
      async (_, track) => {
        if (!track) throw new Error('Missing durable checkpoint tracker');
        await track.beforeDispatch();
        await track.observe(sample);
        await track.beforeDispatch();
        throw withObservedUsage(new Error('interrupted second step'), sample);
      }
    )
  ).rejects.toThrow();
  expect(f.price).toHaveBeenCalledOnce();
  expect(finalizeChat).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      status: 'failed',
      actualCredits: 40,
      metadata: expect.objectContaining({
        provider_dispatched: true,
        meet_room_step_pending: true,
        meet_room_observed_usage: {
          inputTokens: 200,
          outputTokens: 40,
          searchCount: 0,
        },
        usage_source: 'unpriced_partial',
      }),
    }),
    undefined
  );
});

it('records broker-confirmed zero usage before allowing a reserved attempt to fall back', async () => {
  const failure = new MeetAiProviderAttemptError(
    'unavailable',
    true,
    false,
    true
  );
  const finalizePrivateChat = vi.fn(async () => 'failed' as const);
  f.price.mockResolvedValueOnce({ billedCredits: 40, providerCostUsd: 0.004 });
  f.price.mockResolvedValueOnce({ billedCredits: 0, providerCostUsd: 0 });
  await expect(
    billMeetChat(
      {
        ...input,
        requestId: 'meet-private:meeting:requester:request:attempt-0',
        privateChat: true,
        candidate: { index: 0, hasNext: true },
        finalizePrivateChat,
      },
      async (_, tracker) => {
        await tracker!.beforeDispatch();
        throw failure;
      }
    )
  ).rejects.toMatchObject({
    settlementConfirmed: true,
    zeroSettlementConfirmed: true,
  });
  expect(confirmPrivateChatCharge).toHaveBeenCalledExactlyOnceWith({
    runId: 'run',
    requestId: 'meet-private:meeting:requester:request:attempt-0',
    userId: input.userId,
    workspaceId: input.workspaceId,
  });
  expect(f.checkpoint).toHaveBeenLastCalledWith({
    metadata: expect.objectContaining({
      provider_dispatched: true,
      meet_room_step_pending: false,
      meet_room_observed_usage: {
        inputTokens: 0,
        outputTokens: 0,
        searchCount: 0,
      },
    }),
  });
  expect(finalizePrivateChat).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 'failed', actualCredits: 0 }),
    undefined,
    { index: 0, canFallback: true, payerWorkspaceId: input.workspaceId }
  );
});

it('INV-25: suppresses search reservation and tags activity=scenario in billing metadata', async () => {
  let receivedAllowSearch: boolean | undefined;
  await billMeetChat(
    {
      ...input,
      allowSearch: true,
      activity: 'scenario',
    },
    async (allowSearch) => {
      receivedAllowSearch = allowSearch;
      return measuredAnswer;
    }
  );
  expect(receivedAllowSearch).toBe(false);
  expect(f.price.mock.calls.every(([call]) => !call.searchCount)).toBe(true);
  expect(f.begin).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        app: 'meet',
        activity: 'scenario',
      }),
    })
  );
  expect(f.step).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        app: 'meet',
        activity: 'scenario',
      }),
    })
  );
});
