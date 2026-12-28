import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureConsole,
  failingProviderStream,
} from '../test-fixtures/provider-stream-error';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  streamText: vi.fn(),
  withAiMemory: vi.fn(),
  deduct: vi.fn(),
  planModel: null as string | null,
  reasoning: 8 as number | undefined,
  scopes: ['gemini-2.5-flash'],
  keyLookup: null as null | { data: null; error: Record<string, unknown> },
}));
vi.mock('@ai-sdk/google', () => ({ google: vi.fn() }));
vi.mock('../memory', () => ({ withAiMemory: mocks.withAiMemory }));
vi.mock('../api-key-hash', () => ({ validateApiKeyHash: async () => true }));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: async () => 100,
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: async () => ({ allowed: true, remainingCredits: 100 }),
  deductAiCredits: (...args: unknown[]) => mocks.deduct(...args),
}));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  PlanModelResolutionError: class extends Error {},
  resolvePlanModel: async (args: { requestedModel: string }) => ({
    modelId: mocks.planModel ?? `google/${args.requestedModel}`,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      if (table === 'workspace_api_keys') {
        const query = {
          select: () => query,
          eq: () => query,
          or: () => query,
          single: async () =>
            mocks.keyLookup ?? {
              data: {
                id: 'key-1',
                created_by: 'user-1',
                scopes: mocks.scopes,
                key_hash: 'synthetic',
              },
              error: null,
            },
        };
        return query;
      }
      return { insert: mocks.insert };
    },
    rpc: async () => ({ data: 26000, error: null }),
  }),
}));
vi.mock('ai', () => ({ streamText: mocks.streamText }));
mocks.streamText.mockImplementation(
  (options: { onFinish: (value: unknown) => Promise<void> }) => ({
    textStream: (async function* () {
      await options.onFinish({
        text: 'Synthetic answer',
        finishReason: 'stop',
        usage: {
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          outputTokenDetails: { reasoningTokens: mocks.reasoning },
        },
      });
      yield 'Synthetic answer';
    })(),
  })
);

import { createPOST } from './route';
import { generateThinkingConfig } from './thinking';

function createRequest(
  accessId = 'key-1',
  prompt = 'Synthetic prompt',
  configs: Record<string, unknown> = { model: 'gemini-2.5-flash' }
) {
  return new Request('https://example.test/api/ai/generate', {
    method: 'POST',
    headers: { 'x-request-id': 'synthetic-client-content' },
    body: JSON.stringify({
      prompt,
      accessKey: { id: accessId, value: 'synthetic-key-value' },
      configs: { wsId: 'workspace-1', ...configs },
    }),
  }) as NextRequest;
}

const requestId = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
);

describe('generate output accounting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withAiMemory.mockReset();
    mocks.keyLookup = null;
    mocks.planModel = null;
    mocks.scopes = ['gemini-2.5-flash'];
    mocks.deduct.mockResolvedValue({ success: true });
    mocks.insert.mockReturnValue({
      select: () => ({
        single: async () => ({
          data: { id: 'execution-1' },
          error: null,
        }),
      }),
    });
  });

  it.each([undefined, 0, 8, 20])(
    'keeps total output in the API and prices %s reasoning tokens once',
    async (reasoning) => {
      mocks.reasoning = reasoning;
      const response = await createPOST()(createRequest());
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.usage).toEqual({
        inputTokens: 100,
        outputTokens: 20,
        reasoningTokens: reasoning ?? 0,
        totalTokens: 120,
      });
      expect(body.cost.totalCost).toBe('$0.00008000');
      expect(mocks.deduct).toHaveBeenCalledWith(
        expect.objectContaining({
          outputTokens: 20,
          reasoningTokens: reasoning ?? 0,
        })
      );
      expect(mocks.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          output_tokens: 20 - (reasoning ?? 0),
          reasoning_tokens: reasoning ?? 0,
          total_tokens: 120,
        })
      );
    }
  );

  it('logs only the error code and request id when the access key lookup fails', async () => {
    const accessId = 'not-a-uuid-synthetic-id';
    mocks.keyLookup = {
      data: null,
      error: {
        code: '22P02',
        message: `invalid input syntax for type uuid: "${accessId}"`,
        details: accessId,
        hint: '',
      },
    };
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await createPOST()(createRequest(accessId));

    expect(response.status).toBe(400);
    expect(logged.mock.calls).toEqual([
      ['Invalid accessId or accessKey', { code: '22P02', requestId }],
    ]);
  });

  it('omits malformed database codes without coercing them', async () => {
    mocks.keyLookup = {
      data: null,
      error: { code: ['22P02'], details: 'Synthetic private input' },
    };
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await createPOST()(createRequest());

    expect(response.status).toBe(400);
    expect(logged.mock.calls).toEqual([
      ['Invalid accessId or accessKey', { code: null, requestId }],
    ]);
  });

  it('correlates save and credit deduction failures without logging private fields', async () => {
    mocks.insert.mockReturnValue({
      select: () => ({
        single: async () => ({
          data: null,
          error: {
            code: '23514',
            message: 'Synthetic constraint failure',
            details: 'Synthetic prompt',
            hint: 'Synthetic output',
          },
        }),
      }),
    });
    mocks.deduct.mockRejectedValue(
      Object.assign(new Error('Synthetic deduction failure'), {
        name: 'Synthetic private content',
        code: 'synthetic-key-value',
      })
    );
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await createPOST()(createRequest());

    expect(response.status).toBe(200);
    expect(logged.mock.calls).toEqual([
      ['Error saving AI execution', { code: '23514', requestId }],
      ['Failed to deduct AI credits:', { errorName: 'Error', requestId }],
    ]);
    expect(logged.mock.calls[0]?.[1].requestId).toBe(
      logged.mock.calls[1]?.[1].requestId
    );
  });

  it('keeps the prompt out of the console when the provider errors mid-stream', async () => {
    const prompt = 'generate-private-prompt-sentinel';
    const { model, streamText } = await failingProviderStream(prompt);
    mocks.withAiMemory.mockResolvedValueOnce(model);
    mocks.streamText.mockImplementationOnce(streamText);
    using captured = captureConsole();

    const response = await createPOST()(createRequest('key-1', prompt));
    expect({
      status: response.status,
      body: await response.json(),
    }).toMatchObject({
      status: 200,
      body: { output: 'Partial reply', finishReason: 'error' },
    });

    captured.expectNoPrompt(prompt);
    expect(console.error).toHaveBeenCalledWith('AI generation stream failed', {
      errorName: 'Error',
      requestId,
    });
  });

  it('logs only a safe exception name and request id for a failed generation', async () => {
    mocks.withAiMemory.mockRejectedValue(
      Object.assign(new Error('Synthetic provider request failed'), {
        name: 'synthetic-key-value',
        responseBody: 'Synthetic prompt',
      })
    );
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await createPOST()(createRequest());

    expect(response.status).toBe(500);
    expect(logged.mock.calls).toEqual([
      ['AI request failed', { errorName: 'Error', requestId }],
    ]);
  });

  // 100 input and 20 output tokens, 8 of them reasoning.
  it.each([
    [
      'gemini-2.0-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite',
      '$0.00001800',
    ],
    [
      'gemini-2.0-flash-lite',
      'gemini-2.5-flash-lite',
      'gemini-2.0-flash-lite',
      '$0.00001350',
    ],
    [
      'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      '$0.00008000',
    ],
    [
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite',
      '$0.00001800',
    ],
    ['gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-3.8-flash', '$0.00015000'],
  ])('%s runs %s and is billed as %s', async (name, ran, billed, cost) => {
    mocks.reasoning = 8;
    mocks.scopes = [name];
    const response = await createPOST()(
      createRequest('key-1', 'Synthetic prompt', { model: name })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      cost: { totalCost: cost },
      model: ran,
    });
    expect(mocks.deduct).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        metadata: { model: ran, requestedModel: name },
        modelId: billed,
      })
    );
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ model_id: name })
    );
  });

  it('never bills a plan default above the price of the sent name', async () => {
    mocks.scopes = ['gemini-2.0-flash'];
    mocks.planModel = 'google/gemini-3.5-flash-lite';
    const response = await createPOST()(
      createRequest('key-1', 'Synthetic prompt', { model: 'gemini-2.0-flash' })
    );
    expect(await response.json()).toMatchObject({
      cost: { totalCost: '$0.00001800' },
      model: 'gemini-3.5-flash-lite',
    });
    expect(mocks.deduct).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'gemini-2.0-flash' })
    );
  });

  it.each([
    [{}, ['gemini-2.0-flash-lite'], 200],
    [{}, ['gemini-2.5-flash-lite'], 200],
    [{}, ['gemini-2.5-pro'], 400],
    [{ model: 'google/gemini-2.5-flash' }, ['gemini-2.5-flash'], 200],
    // The right to the model behind a name is not the right to the name.
    [{ model: 'gemini-2.0-flash' }, ['gemini-2.5-flash-lite'], 400],
    [{ model: 'gemini-2.5-pro' }, ['gemini-2.5-flash'], 400],
    [{ model: 'gemini-3.8-flash' }, ['gemini-2.5-pro'], 400],
    [{ model: 'openai/gemini-2.5-flash' }, ['gemini-2.5-flash'], 400],
    [{ model: 'gemini-2.5-flash' }, [], 400],
  ])('checks %j against a key for %j', async (configs, scopes, status) => {
    mocks.scopes = scopes;
    using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await createPOST()(
      createRequest('key-1', 'Synthetic prompt', configs)
    );
    expect(response.status).toBe(status);
    expect(mocks.streamText).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    expect(mocks.deduct).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it('runs nothing when the plan answers with a model without a price', async () => {
    mocks.planModel = 'openai/synthetic-model';
    using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await createPOST()(createRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.deduct).not.toHaveBeenCalled();
  });
});

describe('generateThinkingConfig', () => {
  it.each([
    ['gemini-2.5-flash-lite', undefined, { thinkingBudget: 0 }],
    ['gemini-2.5-flash-lite', 2048, { thinkingBudget: 2048 }],
    ['gemini-3.5-flash-lite', 0, { thinkingLevel: 'minimal' }],
    ['gemini-3.8-flash', 0, { thinkingLevel: 'low' }],
    ['gemini-3.8-flash', 1024, { thinkingLevel: 'low' }],
    ['gemini-3.8-flash', 8192, { thinkingLevel: 'medium' }],
    ['gemini-3.8-flash', 20_000, { thinkingLevel: 'high' }],
    ['gemini-3.8-flash', -1, {}],
  ])('gives %s with budget %s %j', (model, thinkingBudget, expected) => {
    expect(generateThinkingConfig(model, { thinkingBudget })).toEqual({
      includeThoughts: false,
      ...expected,
    });
  });
});
