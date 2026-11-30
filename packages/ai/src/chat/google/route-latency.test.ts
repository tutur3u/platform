import { MockLanguageModelV4 } from 'ai/test';
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonSchema, smoothStream, tool } from 'ai';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const CHAT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE = 'Synthetic latency probe';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  authorizeAiWorkspace: vi.fn(),
  beginPersistence: vi.fn(),
  creditPreflight: vi.fn(),
  deductAiCredits: vi.fn(),
  moveTempFilesToThread: vi.fn(),
  persistUserMessage: vi.fn(),
  prepareMiraRuntime: vi.fn(),
  releaseAiPersistenceRequest: vi.fn(),
  resolveChatIdForUser: vi.fn(),
  resolvePlanModel: vi.fn(),
  rpc: vi.fn(),
  streamText: vi.fn(),
  withAiMemory: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: mocks.after,
}));
vi.mock('../../memory', () => ({ withAiMemory: mocks.withAiMemory }));
vi.mock('../../credits/check-credits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../credits/check-credits')>()),
  deductAiCredits: mocks.deductAiCredits,
}));
vi.mock('../../credits/resolve-plan-model', () => ({
  resolvePlanModel: mocks.resolvePlanModel,
  PlanModelResolutionError: class PlanModelResolutionError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = 'PlanModelResolutionError';
      this.code = code;
    }
  },
}));
vi.mock('./route-credits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route-credits')>()),
  performCreditPreflight: mocks.creditPreflight,
}));
vi.mock('./route-auth', () => ({
  authorizeAiWorkspace: mocks.authorizeAiWorkspace,
  resolveAiRouteAuth: vi.fn(),
  isInternalTuturuuuAiUser: vi.fn(),
}));
vi.mock('./route-chat-resolution', () => ({
  resolveChatIdForUser: mocks.resolveChatIdForUser,
  moveTempFilesToThread: mocks.moveTempFilesToThread,
}));
vi.mock('./route-message-preparation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route-message-preparation')>()),
  prepareProcessedMessages: async () => ({
    processedMessages: [{ role: 'user', content: MESSAGE }],
  }),
  persistLatestUserMessage: mocks.persistUserMessage,
  extractLatestUserMessageContent: () => MESSAGE,
}));
vi.mock('./route-mira-runtime', () => ({
  prepareMiraRuntime: mocks.prepareMiraRuntime,
}));
vi.mock('./request-persistence-lease', () => ({
  beginAiPersistenceRequest: mocks.beginPersistence,
  createAiPersistenceFinisher: () => vi.fn(),
  releaseAiPersistenceRequest: mocks.releaseAiPersistenceRequest,
}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: mocks.streamText,
}));

import { PlanModelResolutionError } from '../../credits/resolve-plan-model';
import { MIRA_EMPTY_REPLY_MESSAGE } from './mira-empty-reply';
import { createPOST } from './route';

type ProviderStreamPart =
  Awaited<
    ReturnType<MockLanguageModelV4['doStream']>
  >['stream'] extends ReadableStream<infer Part>
    ? Part
    : never;

function providerStream(...parts: ProviderStreamPart[]) {
  const stream = new ReadableStream<ProviderStreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
  return { stream };
}

function providerUsage(input: number, output: number, reasoning = 0) {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output - reasoning, reasoning },
  };
}

async function useProviderModel(model: MockLanguageModelV4) {
  const { streamText } = await vi.importActual<typeof import('ai')>('ai');
  mocks.withAiMemory.mockResolvedValue(model);
  mocks.streamText.mockImplementationOnce(streamText);
}

function fundedRequest(
  resolveAuth: (
    request: NextRequest
  ) => Promise<
    | { ok: true; supabase: object; user: { id: string } }
    | { ok: false; response: Response }
  > = async () => ({
    ok: true,
    supabase: {},
    user: { id: USER_ID },
  })
) {
  const handler = createPOST({
    brokerPolicy: 'legacy-env',
    resolveAuth: resolveAuth as never,
  });
  return handler(
    new Request('http://localhost/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({
        id: CHAT_ID,
        model: 'gemini-2.5-flash',
        wsId: WS_ID,
        messages: [{ role: 'user', parts: [{ type: 'text', text: MESSAGE }] }],
      }),
    }) as NextRequest
  );
}

async function readChunkWithin(
  stream: TransformStream<unknown, { text?: string; type?: string }>,
  text: string,
  timeoutMs: number
) {
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const pending = reader.read();
  await writer.write({ type: 'text-delta', id: 'text-1', text });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending.then((chunk) => ({ timedOut: false as const, chunk })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
    await writer.abort().catch(() => undefined);
  }
}

describe('mira server first-byte route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorizeAiWorkspace.mockResolvedValue({ ok: true, wsId: WS_ID });
    mocks.resolveChatIdForUser.mockResolvedValue({ chatId: CHAT_ID });
    mocks.resolvePlanModel.mockResolvedValue({
      modelId: 'google/gemini-2.5-flash',
    });
    mocks.moveTempFilesToThread.mockResolvedValue(null);
    mocks.persistUserMessage.mockResolvedValue(null);
    mocks.creditPreflight.mockResolvedValue({ cappedMaxOutput: 64 });
    mocks.prepareMiraRuntime.mockResolvedValue({ miraTools: undefined });
    mocks.withAiMemory.mockResolvedValue({ modelId: 'memory-model' });
    mocks.beginPersistence.mockResolvedValue({ lease: null, response: null });
    mocks.streamText.mockReturnValue({
      toUIMessageStreamResponse: () => new Response('stream'),
    });
  });

  it('resolves the owned chat and the plan together, then keeps the same stream inputs', async () => {
    let releasePlan: ((value: { modelId: string }) => void) | undefined;
    let releaseChat: ((value: { chatId: string }) => void) | undefined;
    mocks.resolvePlanModel.mockImplementation(
      () =>
        new Promise((resolve) => {
          releasePlan = resolve;
        })
    );
    mocks.resolveChatIdForUser.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseChat = resolve;
        })
    );

    const pending = fundedRequest();
    await vi.waitFor(() => {
      expect(releasePlan).toEqual(expect.any(Function));
      expect(releaseChat).toEqual(expect.any(Function));
    });
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.moveTempFilesToThread).not.toHaveBeenCalled();
    expect(mocks.persistUserMessage).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();

    releasePlan?.({ modelId: 'google/gemini-2.5-flash' });
    releaseChat?.({ chatId: CHAT_ID });
    const response = await pending;

    expect(response.status).toBe(200);
    expect(mocks.resolvePlanModel).toHaveBeenCalledWith({
      capability: 'language',
      requestedModel: 'gemini-2.5-flash',
      wsId: WS_ID,
    });
    expect(mocks.resolveChatIdForUser).toHaveBeenCalledWith(
      CHAT_ID,
      expect.any(Function),
      expect.any(Function)
    );
    expect(mocks.withAiMemory).toHaveBeenCalledWith(
      expect.objectContaining({ customId: CHAT_ID, userId: USER_ID })
    );
    expect(mocks.streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        maxOutputTokens: 64,
        messages: [{ role: 'user', content: MESSAGE }],
      })
    );
  });

  it('releases a credit reservation after the provider rejects the stream', async () => {
    const lease = {
      chatId: CHAT_ID,
      leaseToken: 'lease',
      requestId: 'request',
    };
    mocks.beginPersistence.mockResolvedValue({ lease, response: null });
    mocks.releaseAiPersistenceRequest.mockResolvedValue(true);
    mocks.resolvePlanModel.mockResolvedValue({
      modelId: 'google/gemini-4-hydrogen',
    });
    mocks.creditPreflight.mockResolvedValue({
      cappedMaxOutput: 64,
      reservationId: 'reservation',
    });
    mocks.rpc.mockResolvedValue({
      data: [{ success: true, remaining_credits: 100 }],
      error: null,
    });
    await useProviderModel(
      new MockLanguageModelV4({
        doStream: async () => {
          throw new Error('Provider rejected the stream');
        },
      })
    );
    const response = await fundedRequest();
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"type":"error"');
    expect(mocks.streamText).toHaveBeenCalledWith(
      expect.objectContaining({ reasoning: 'low' })
    );
    expect(mocks.after).toHaveBeenCalledOnce();
    const work = mocks.after.mock.calls[0]?.[0];
    expect(work).toBeInstanceOf(Promise);
    await work;

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'release_fixed_ai_credit_reservation',
      expect.objectContaining({ p_reservation_id: 'reservation' })
    );
    expect(mocks.releaseAiPersistenceRequest).toHaveBeenCalledOnce();
  });

  it('settles completed token and search usage when the next provider step errors', async () => {
    const error = new Error('sensitive upstream detail');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.creditPreflight.mockResolvedValue({
      cappedMaxOutput: 64,
      reservationId: 'reservation',
      reservedCredits: 100,
      inputPricePerToken: 0.0000001,
      outputPricePerToken: 0.0000001,
    });
    mocks.rpc.mockResolvedValue({
      data: [{ success: true, remaining_credits: 99 }],
      error: null,
    });
    mocks.deductAiCredits.mockResolvedValue({ success: true });
    mocks.prepareMiraRuntime.mockResolvedValue({
      miraTools: {
        no_action_needed: tool({
          inputSchema: jsonSchema({ type: 'object' }),
          execute: async () => ({}),
        }),
      },
    });
    const firstStep = providerStream(
      {
        type: 'tool-call',
        toolCallId: 'call-0',
        toolName: 'no_action_needed',
        input: '{}',
      },
      {
        type: 'finish',
        finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
        usage: providerUsage(10, 5, 2),
        providerMetadata: {
          google: { groundingMetadata: { webSearchQueries: ['query'] } },
        },
      }
    );
    const model = new MockLanguageModelV4({
      doStream: vi
        .fn<MockLanguageModelV4['doStream']>()
        .mockResolvedValueOnce(firstStep)
        .mockRejectedValueOnce(error),
    });
    await useProviderModel(model);

    const response = await fundedRequest();
    const body = await response.text();
    await mocks.after.mock.calls[0]?.[0];
    expect(model.doStreamCalls).toHaveLength(2);
    expect(body).toContain('Could not complete the request. Please try again.');
    expect(body).not.toContain(error.message);
    expect(log).toHaveBeenCalledWith('AI chat stream failed.', {
      failure: 'fatal',
    });
    expect(log.mock.calls.flat()).not.toContain(error);
    log.mockRestore();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'settle_metered_ai_credit_reservation',
      expect.objectContaining({
        p_reservation_id: 'reservation',
        p_input_tokens: 10,
        p_output_tokens: 5,
        p_reasoning_tokens: 2,
      })
    );
    expect(mocks.deductAiCredits).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ inputTokens: 0, searchCount: 1 })
    );
  });

  it('keeps an HTTP-200 provider stream error out of logs and the client response', async () => {
    const error = Object.assign(new Error('synthetic provider diagnostic'), {
      statusCode: 503,
      data: { diagnostic: 'synthetic provider payload' },
    });
    await useProviderModel(
      new MockLanguageModelV4({
        doStream: providerStream({
          type: 'error',
          error,
        }),
      })
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await fundedRequest();
      expect(response.status).toBe(200);
      const body = await response.text();
      await mocks.after.mock.calls[0]?.[0];
      expect(body).toContain(
        'Could not complete the request. Please try again.'
      );
      expect(body).not.toContain(error.message);
      expect(log).toHaveBeenCalledWith('AI chat stream failed.', {
        failure: 'unavailable',
      });
      expect(log.mock.calls.flat()).not.toContain(error);
      expect(JSON.stringify(log.mock.calls)).not.toContain(
        'synthetic provider'
      );
    } finally {
      log.mockRestore();
    }
  });

  it('preserves the intentional empty-reply message in the SSE response', async () => {
    await useProviderModel(
      new MockLanguageModelV4({
        doStream: providerStream({
          type: 'finish',
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: providerUsage(0, 0),
        }),
      })
    );
    const response = await fundedRequest();
    expect(await response.text()).toContain(MIRA_EMPTY_REPLY_MESSAGE);
    await mocks.after.mock.calls[0]?.[0];
  });

  it('returns a generic 500 without the server stack trace', async () => {
    const error = new Error('db exploded');
    error.stack =
      'Error: db exploded\n    at internalModule (/srv/app/secret.ts:1:1)';
    mocks.creditPreflight.mockRejectedValue(error);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await fundedRequest();
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).not.toContain('secret.ts');
    expect(body).not.toContain('db exploded');
    expect(JSON.parse(body)).toEqual({
      error: 'Could not complete the request. Please try again.',
      message: 'Could not complete the request. Please try again.',
    });
  });

  it('still prefers a plan failure over a foreign chat', async () => {
    mocks.resolvePlanModel.mockRejectedValue(
      new PlanModelResolutionError('NO_ALLOCATION', 'No allocation')
    );
    mocks.resolveChatIdForUser.mockResolvedValue({
      error: new Response('Chat not found', { status: 404 }),
    });

    const response = await fundedRequest();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'NO_ALLOCATION' });
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.moveTempFilesToThread).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated request before scope or credits', async () => {
    const response = await fundedRequest(async () => ({
      ok: false,
      response: new Response('Unauthorized', { status: 401 }),
    }));
    expect(response.status).toBe(401);
    expect(mocks.authorizeAiWorkspace).not.toHaveBeenCalled();
    expect(mocks.resolveChatIdForUser).not.toHaveBeenCalled();
    expect(mocks.resolvePlanModel).not.toHaveBeenCalled();
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('rejects a non-member before plan, chat, or credit reads', async () => {
    mocks.authorizeAiWorkspace.mockResolvedValue({
      ok: false,
      response: Response.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      ),
    });

    const response = await fundedRequest();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Workspace access denied' });
    expect(mocks.resolvePlanModel).not.toHaveBeenCalled();
    expect(mocks.resolveChatIdForUser).not.toHaveBeenCalled();
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('rejects a request with no credits before the model starts', async () => {
    mocks.creditPreflight.mockResolvedValue({
      error: Response.json(
        { error: 'AI credits insufficient', code: 'INSUFFICIENT_CREDITS' },
        { status: 403 }
      ),
    });

    const response = await fundedRequest();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
    });
    expect(mocks.prepareMiraRuntime).not.toHaveBeenCalled();
    expect(mocks.withAiMemory).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('rejects a foreign chat before writes or the model', async () => {
    mocks.resolveChatIdForUser.mockResolvedValue({
      error: new Response('Chat not found', { status: 404 }),
    });

    const response = await fundedRequest();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Chat not found');
    expect(mocks.moveTempFilesToThread).not.toHaveBeenCalled();
    expect(mocks.persistUserMessage).not.toHaveBeenCalled();
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('puts only stage durations on the streamed response', async () => {
    const response = await fundedRequest();
    const timing = response.headers.get('Server-Timing');

    expect(response.status).toBe(200);
    expect(timing).toMatch(
      /^auth;dur=\d+\.\d, scope;dur=\d+\.\d, credits;dur=\d+\.\d, history;dur=\d+\.\d, context;dur=\d+\.\d, model-start;dur=\d+\.\d$/
    );
    expect(timing).not.toContain(USER_ID);
    expect(timing).not.toContain(WS_ID);
    expect(timing).not.toContain(CHAT_ID);
    expect(timing).not.toContain(MESSAGE);
    expect(timing).not.toContain('gemini');
    expect(await response.text()).toBe('stream');
  });

  it('emits the first text chunk without waiting on a word or delay buffer', async () => {
    await fundedRequest();
    const transforms =
      mocks.streamText.mock.calls[0]?.[0].experimental_transform;
    expect(Array.isArray(transforms)).toBe(true);
    const [transform] = transforms;
    expect(typeof transform).toBe('function');

    const buffered = await readChunkWithin(
      smoothStream({ delayInMs: null })({ tools: {} }),
      'Hel',
      40
    );
    expect(buffered.timedOut).toBe(true);

    const immediate = await readChunkWithin(
      transform({ tools: {} }),
      'Hel',
      40
    );
    expect(immediate.timedOut).toBe(false);
    if (!immediate.timedOut) {
      expect(immediate.chunk.value).toMatchObject({
        type: 'text-delta',
        text: 'Hel',
      });
    }
  });
});
