import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultsByTier, toolFirstModel } from '../../test-fixtures/tool-first';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createChatReservationSettlement: vi.fn(),
  deductAiCredits: vi.fn(),
  estimateProcessedMessagesInputTokens: vi.fn(),
  gateway: vi.fn(),
  getPermissions: vi.fn(),
  google: vi.fn(),
  hasExhaustedChatCreditBudget: vi.fn(),
  performCreditPreflight: vi.fn(),
  prepareProcessedMessages: vi.fn(),
  recordUnbilledAiCharge: vi.fn(),
  releaseReservation: vi.fn(),
  resolvePlanModel: vi.fn(),
  settleReservation: vi.fn(),
  stepCountIs: vi.fn(),
  streamText: vi.fn(),
}));

vi.mock('@ai-sdk/google', () => ({
  google: (...args: Parameters<typeof mocks.google>) => mocks.google(...args),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();

  return {
    ...actual,
    gateway: (...args: Parameters<typeof mocks.gateway>) =>
      mocks.gateway(...args),
    stepCountIs: (...args: Parameters<typeof mocks.stepCountIs>) =>
      mocks.stepCountIs(...args),
    streamText: (...args: Parameters<typeof mocks.streamText>) =>
      mocks.streamText(...args),
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
  createClient: vi.fn(async () => ({})),
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof mocks.getPermissions>) =>
    mocks.getPermissions(...args),
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../chat/google/route-credits', () => ({
  createChatReservationSettlement: (
    ...args: Parameters<typeof mocks.createChatReservationSettlement>
  ) => mocks.createChatReservationSettlement(...args),
  estimateProcessedMessagesInputTokens: (
    ...args: Parameters<typeof mocks.estimateProcessedMessagesInputTokens>
  ) => mocks.estimateProcessedMessagesInputTokens(...args),
  hasExhaustedChatCreditBudget: (
    ...args: Parameters<typeof mocks.hasExhaustedChatCreditBudget>
  ) => mocks.hasExhaustedChatCreditBudget(...args),
  performCreditPreflight: (
    ...args: Parameters<typeof mocks.performCreditPreflight>
  ) => mocks.performCreditPreflight(...args),
}));

vi.mock('../chat/google/route-message-preparation', () => ({
  prepareProcessedMessages: (
    ...args: Parameters<typeof mocks.prepareProcessedMessages>
  ) => mocks.prepareProcessedMessages(...args),
}));

vi.mock('../credits/check-credits', () => ({
  deductAiCredits: (...args: Parameters<typeof mocks.deductAiCredits>) =>
    mocks.deductAiCredits(...args),
  recordUnbilledAiCharge: (
    ...args: Parameters<typeof mocks.recordUnbilledAiCharge>
  ) => mocks.recordUnbilledAiCharge(...args),
}));

vi.mock('../credits/resolve-plan-model', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../credits/resolve-plan-model')>();

  return {
    ...actual,
    resolvePlanModel: (...args: Parameters<typeof mocks.resolvePlanModel>) =>
      mocks.resolvePlanModel(...args),
  };
});

import { createPOST, type MindRouteCallbacks } from './route';

function createRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai/mind', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
}

function createAuthRejectedCallbacks(): MindRouteCallbacks {
  return {
    applyPatch: async () => null,
    createPatch: async () => null,
    ensureThread: async () => '00000000-0000-4000-8000-000000000001',
    getSnapshot: async () => null,
    listBoards: async () => [],
    persistMessage: async () => {},
    resolveAccess: async () => ({
      ok: false,
      response: new Response('access failed', { status: 403 }),
    }),
    resolveAuth: async () => ({
      ok: false,
      response: new Response('auth failed', { status: 401 }),
    }),
    searchNodes: async () => [],
  };
}

function createAcceptedCallbacks({
  email = 'dev@tuturuuu.com',
}: {
  email?: string;
} = {}): MindRouteCallbacks {
  return {
    ...createAuthRejectedCallbacks(),
    ensureThread: async () => '00000000-0000-4000-8000-000000000001',
    listBoards: async () => [],
    persistMessage: async () => {},
    resolveAccess: async () => ({ ok: true, wsId: 'workspace-1' }),
    resolveAuth: async () => ({
      ok: true,
      supabase: {} as never,
      user: { email, id: 'user-1' } as never,
    }),
  };
}

describe('mind route payload validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({});
    mocks.releaseReservation.mockResolvedValue(undefined);
    mocks.settleReservation.mockResolvedValue(undefined);
    mocks.createChatReservationSettlement.mockReturnValue({
      release: mocks.releaseReservation,
      settle: undefined,
    });
    mocks.estimateProcessedMessagesInputTokens.mockReturnValue(42);
    mocks.hasExhaustedChatCreditBudget.mockReturnValue(false);
    mocks.deductAiCredits.mockResolvedValue({
      creditsDeducted: 1,
      error: null,
      remainingCredits: 999,
      success: true,
    });
    mocks.recordUnbilledAiCharge.mockResolvedValue(true);
    mocks.google.mockImplementation((modelId: string) => ({
      modelId,
      provider: 'google',
    }));
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn(() => false),
    });
    mocks.performCreditPreflight.mockResolvedValue({ cappedMaxOutput: null });
    mocks.prepareProcessedMessages.mockResolvedValue({
      processedMessages: [{ content: 'plan this', role: 'user' }],
    });
    mocks.resolvePlanModel.mockResolvedValue({
      allocationId: 'allocation-1',
      modelId: 'google/gemini-2.5-flash',
      source: 'requested',
      tier: 'PRO',
    });
    mocks.stepCountIs.mockReturnValue('stop-after-steps');
    mocks.streamText.mockReturnValue({
      toUIMessageStreamResponse: () => new Response('stream ok'),
    });
  });

  it.each(defaultsByTier)(
    '$tier $modelId: streams, persists, and settles a post-tool reply',
    async (plan) => {
      const { modelId } = plan;
      const sdk = await vi.importActual<typeof import('ai')>('ai');
      const reply = 'The workspace has no active boards.';
      const model = toolFirstModel({
        modelId,
        toolName: 'list_mindboards',
        text: reply,
      });
      const persistMessage = vi.fn(async () => {});
      mocks.google.mockReturnValueOnce(model);
      mocks.stepCountIs.mockImplementationOnce(sdk.stepCountIs);
      mocks.streamText.mockImplementationOnce(sdk.streamText);
      mocks.resolvePlanModel.mockResolvedValueOnce(plan);
      mocks.createChatReservationSettlement.mockReturnValueOnce({
        release: mocks.releaseReservation,
        settle: mocks.settleReservation,
      });
      const post = createPOST({ ...createAcceptedCallbacks(), persistMessage });
      const response = await post(
        createRequest({
          boardId: null,
          messages: [],
          wsId: 'personal',
        })
      );

      expect(await response.text()).toContain(reply);
      expect(model.doStreamCalls).toHaveLength(2);
      const result = model.doStreamCalls[1]?.prompt.find(
        ({ role }) => role === 'tool'
      );
      expect(result?.content[0]).toMatchObject({
        output: { type: 'json', value: { boards: [], ok: true } },
      });
      expect(persistMessage).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'assistant', content: reply })
      );
      expect(mocks.performCreditPreflight).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ model: modelId, reserveCredits: true })
      );
      expect(mocks.settleReservation).toHaveBeenCalledExactlyOnceWith({
        inputTokens: 2,
        outputTokens: 2,
        reasoningTokens: 0,
        searchCount: 0,
      });
    }
  );

  it('accepts legacy null board ids before resolving auth', async () => {
    const route = createPOST(createAuthRejectedCallbacks());

    const response = await route(
      createRequest({
        boardId: null,
        messages: [],
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'personal',
      })
    );

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('auth failed');
  });

  it('rejects malformed board ids', async () => {
    const route = createPOST(createAuthRejectedCallbacks());

    const response = await route(
      createRequest({
        boardId: 'not-a-board-id',
        messages: [],
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'personal',
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Invalid Mind AI payload',
    });
  });

  it('streams Google models through the native Google provider', async () => {
    const route = createPOST(createAcceptedCallbacks());

    const response = await route(
      createRequest({
        boardId: null,
        messages: [],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'personal',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('stream ok');
    expect(mocks.google).toHaveBeenCalledWith('gemini-2.5-flash');
    expect(mocks.gateway).not.toHaveBeenCalled();

    const streamOptions = mocks.streamText.mock.calls[0]?.[0];
    expect(streamOptions).toMatchObject({
      model: {
        modelId: 'gemini-2.5-flash',
        provider: 'google',
      },
      providerOptions: {
        google: expect.any(Object),
      },
    });
    expect(streamOptions?.providerOptions).not.toHaveProperty('gateway');
    expect(streamOptions?.providerOptions).not.toHaveProperty('vertex');
    expect(streamOptions?.system).toContain('Plan completeness standard');
    expect(streamOptions?.system).toContain('create_node operations before');
    expect(streamOptions?.system).toContain('Existing graph is authoritative');
    expect(streamOptions?.system).toContain('one applyable draft patch');
    expect(streamOptions?.system).toContain('orphaned nodes');
  });

  it('routes Vertex-prefixed Google models through the gateway provider', async () => {
    mocks.resolvePlanModel.mockResolvedValueOnce({
      allocationId: 'allocation-1',
      modelId: 'google-vertex/gemini-2.5-flash',
      source: 'requested',
      tier: 'PRO',
    });
    mocks.gateway.mockReturnValueOnce({
      modelId: 'google-vertex/gemini-2.5-flash',
      provider: 'gateway',
    });
    const route = createPOST(createAcceptedCallbacks());

    const response = await route(
      createRequest({
        boardId: null,
        messages: [],
        model: 'google-vertex/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'personal',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('stream ok');
    expect(mocks.google).not.toHaveBeenCalled();
    expect(mocks.gateway).toHaveBeenCalledWith(
      'google-vertex/gemini-2.5-flash'
    );

    const streamOptions = mocks.streamText.mock.calls[0]?.[0];
    expect(streamOptions).toMatchObject({
      model: {
        modelId: 'google-vertex/gemini-2.5-flash',
        provider: 'gateway',
      },
    });
    expect(streamOptions).not.toHaveProperty('providerOptions.google');
  });

  it('blocks Mind file conversion for group storage without group view permission', async () => {
    vi.stubEnv('MARKITDOWN_ENDPOINT_URL', 'http://markitdown:8000/markitdown');
    vi.stubEnv('MARKITDOWN_ENDPOINT_SECRET', 'secret');
    mocks.getPermissions.mockResolvedValueOnce({
      withoutPermission: vi.fn(
        (permission: string) => permission === 'view_user_groups'
      ),
    });
    const route = createPOST(createAcceptedCallbacks());

    const response = await route(
      createRequest({
        boardId: null,
        messages: [],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('stream ok');

    const streamOptions = mocks.streamText.mock.calls[0]?.[0] as
      | {
          tools?: Record<
            string,
            {
              execute?: (args: Record<string, unknown>) => Promise<unknown>;
            }
          >;
        }
      | undefined;
    const convertTool = streamOptions?.tools?.convert_file_to_markdown;
    expect(convertTool?.execute).toEqual(expect.any(Function));

    const createAdminClientCalls = mocks.createAdminClient.mock.calls.length;
    const result = await convertTool?.execute?.({
      storagePath:
        'workspace-1/user-groups/11111111-1111-4111-8111-111111111111/private.pdf',
    });

    expect(result).toEqual({
      ok: false,
      error: 'You do not have permission to read this user-group file.',
    });
    expect(mocks.createAdminClient).toHaveBeenCalledTimes(
      createAdminClientCalls
    );
  });

  it('normalizes legacy Gemini 3.1 Flash Lite preview requests before streaming', async () => {
    mocks.resolvePlanModel.mockResolvedValueOnce({
      allocationId: 'allocation-1',
      modelId: 'google/gemini-3.1-flash-lite',
      source: 'requested',
      tier: 'PRO',
    });
    const route = createPOST(createAcceptedCallbacks());

    const response = await route(
      createRequest({
        boardId: null,
        messages: [],
        model: 'google/gemini-3.1-flash-lite-preview',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'personal',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('stream ok');
    expect(mocks.resolvePlanModel).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedModel: 'google/gemini-3.1-flash-lite',
      })
    );
    expect(mocks.google).toHaveBeenCalledWith('gemini-3.1-flash-lite');
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it('allows non-internal users and deducts from personal credits', async () => {
    const personalWorkspaceQuery = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: 'personal-workspace-1',
        },
        error: null,
      }),
      select: vi.fn().mockReturnThis(),
    };
    const sbAdmin = {
      from: vi.fn(() => personalWorkspaceQuery),
    };
    mocks.createAdminClient.mockResolvedValue(sbAdmin);

    const route = createPOST(
      createAcceptedCallbacks({ email: 'member@example.com' })
    );

    const response = await route(
      createRequest({
        boardId: null,
        creditSource: 'personal',
        messages: [
          { parts: [{ text: 'plan this', type: 'text' }], role: 'user' },
        ],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('stream ok');
    expect(mocks.resolvePlanModel).toHaveBeenCalledWith(
      expect.objectContaining({
        wsId: 'personal-workspace-1',
      })
    );
    expect(mocks.performCreditPreflight).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        wsId: 'personal-workspace-1',
      })
    );

    const streamOptions = mocks.streamText.mock.calls[0]?.[0];
    await streamOptions?.onFinish?.({
      finishReason: 'stop',
      steps: [],
      text: 'Done',
      totalUsage: {
        inputTokens: 10,
        inputTokenDetails: {},
        outputTokens: 20,
        outputTokenDetails: { reasoningTokens: 3 },
        totalTokens: 33,
      },
      usage: undefined,
    } as never);

    expect(mocks.deductAiCredits).toHaveBeenCalledWith({
      feature: 'chat',
      inputTokens: 10,
      modelId: 'google/gemini-2.5-flash',
      outputTokens: 20,
      reasoningTokens: 3,
      userId: 'user-1',
      wsId: 'personal-workspace-1',
    });
  });

  it('reserves credits before persisting user messages, settles on abort, releases on stream start error, and sanitizes stream errors', async () => {
    const persistMessage = vi.fn(async () => {});
    mocks.performCreditPreflight.mockResolvedValueOnce({
      error: new Response('denied', { status: 403 }),
    });
    const deniedRoute = createPOST({
      ...createAcceptedCallbacks(),
      persistMessage,
    });
    const deniedRes = await deniedRoute(
      createRequest({
        boardId: null,
        messages: [{ parts: [{ text: 'hello', type: 'text' }], role: 'user' }],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );
    expect(deniedRes.status).toBe(403);
    expect(persistMessage).not.toHaveBeenCalled();

    mocks.createChatReservationSettlement.mockReturnValue({
      release: mocks.releaseReservation,
      settle: mocks.settleReservation,
    });
    let capturedOnError: ((err: unknown) => string) | undefined;
    mocks.streamText.mockReturnValueOnce({
      toUIMessageStreamResponse: (opts: {
        onError?: (err: unknown) => string;
      }) => {
        capturedOnError = opts.onError;
        return new Response('stream ok');
      },
    });
    const activeRoute = createPOST(createAcceptedCallbacks());
    await activeRoute(
      createRequest({
        boardId: null,
        messages: [{ parts: [{ text: 'hello', type: 'text' }], role: 'user' }],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );
    expect(mocks.performCreditPreflight).toHaveBeenLastCalledWith(
      expect.objectContaining({
        estimatedInputTokens: 42,
        reserveCredits: true,
      })
    );
    const streamOptions = mocks.streamText.mock.calls[0]?.[0];
    await streamOptions?.onAbort?.({
      steps: [
        {
          usage: {
            inputTokens: 12,
            outputTokenDetails: { reasoningTokens: 2 },
            outputTokens: 8,
          },
        },
      ],
    });
    expect(mocks.settleReservation).toHaveBeenCalledWith({
      inputTokens: 12,
      outputTokens: 8,
      reasoningTokens: 2,
      searchCount: 0,
    });
    expect(capturedOnError?.(new Error('internal_rpc_secret_detail'))).toBe(
      'Mind AI could not finish this request.'
    );

    mocks.streamText.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const failedRes = await activeRoute(
      createRequest({
        boardId: null,
        messages: [],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );
    expect(failedRes.status).toBe(500);
    expect(mocks.releaseReservation).toHaveBeenCalled();
  });

  it('releases reservations on async pre-stream errors and settles completed steps on mid-stream stream termination without double-charging', async () => {
    mocks.createChatReservationSettlement.mockReturnValue({
      release: mocks.releaseReservation,
      settle: mocks.settleReservation,
    });

    // Case 1: async pre-stream provider error (0 completed steps) releases once
    let preStreamConsumer:
      | ((input: { stream: ReadableStream }) => Promise<void>)
      | undefined;
    mocks.streamText.mockReturnValueOnce({
      toUIMessageStreamResponse: (opts: {
        consumeSseStream?: (input: { stream: ReadableStream }) => Promise<void>;
      }) => {
        preStreamConsumer = opts.consumeSseStream;
        return new Response('stream ok');
      },
    });
    const route = createPOST(createAcceptedCallbacks());
    await route(
      createRequest({
        boardId: null,
        messages: [{ parts: [{ text: 'hello', type: 'text' }], role: 'user' }],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );
    const preStreamOpts = mocks.streamText.mock.calls[0]?.[0];
    await preStreamOpts?.onError?.({ error: new Error('provider_429') });
    await preStreamConsumer?.({
      stream: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    });
    expect(mocks.releaseReservation).toHaveBeenCalledTimes(1);
    expect(mocks.settleReservation).not.toHaveBeenCalled();

    // Case 2: mid-stream error after step 1 finishes settles step 1 once via consumeSseStream.finally
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({});
    mocks.resolvePlanModel.mockResolvedValue({
      creditSource: 'workspace',
      modelId: 'google/gemini-2.5-flash',
    });
    mocks.prepareProcessedMessages.mockResolvedValue({
      processedMessages: [{ content: 'hello', role: 'user' }],
    });
    mocks.estimateProcessedMessagesInputTokens.mockReturnValue(42);
    mocks.performCreditPreflight.mockResolvedValue({
      cappedMaxOutput: 2048,
      effectiveMaxOutput: 2048,
      remainingCredits: 1000,
    });
    mocks.createChatReservationSettlement.mockReturnValue({
      release: mocks.releaseReservation,
      settle: mocks.settleReservation,
    });
    let midStreamConsumer:
      | ((input: { stream: ReadableStream }) => Promise<void>)
      | undefined;
    mocks.streamText.mockReturnValueOnce({
      toUIMessageStreamResponse: (opts: {
        consumeSseStream?: (input: { stream: ReadableStream }) => Promise<void>;
      }) => {
        midStreamConsumer = opts.consumeSseStream;
        return new Response('stream ok');
      },
    });
    await route(
      createRequest({
        boardId: null,
        clientRunId: 'run-mid-stream-1',
        messages: [{ parts: [{ text: 'hello', type: 'text' }], role: 'user' }],
        model: 'google/gemini-2.5-flash',
        threadId: '00000000-0000-4000-8000-000000000001',
        wsId: 'workspace-1',
      })
    );
    const midStreamOpts = mocks.streamText.mock.calls[0]?.[0];
    midStreamOpts?.onStepFinish?.({
      usage: {
        inputTokens: 15,
        outputTokenDetails: { reasoningTokens: 1 },
        outputTokens: 9,
      },
    });
    await midStreamConsumer?.({
      stream: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    });
    await midStreamOpts?.onError?.({ error: new Error('late_error') });
    expect(mocks.settleReservation).toHaveBeenCalledTimes(1);
    expect(mocks.settleReservation).toHaveBeenCalledWith({
      inputTokens: 15,
      outputTokens: 9,
      reasoningTokens: 1,
      searchCount: 0,
    });
  });
});
