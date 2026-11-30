import type { NextRequest } from 'next/server';
import { tool } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const PERSONAL_WS_ID = '11111111-1111-4111-8111-111111111111';
const CHAT_ID = '5d9feade-803b-4b3f-abd4-fa975b84c527';

const mocks = vi.hoisted(() => ({
  processedMessages: [{ content: 'hi', role: 'user' }] as Array<{
    content: string;
    role: string;
  }>,
  beginPersistence: vi.fn().mockResolvedValue({ lease: null, response: null }),
  creditPreflight: vi.fn(),
  persistUserMessage: vi.fn().mockResolvedValue(null),
  prepareMiraRuntime: vi.fn(),
  resolvePlanModel: vi.fn(),
  streamText: vi.fn(),
  withAiMemory: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: vi.fn((table: string) => {
      if (table === 'workspaces') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: PERSONAL_WS_ID },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: CHAT_ID },
                error: null,
              }),
            }),
          }),
        }),
      };
    }),
  }),
}));

vi.mock('../../memory', () => ({ withAiMemory: mocks.withAiMemory }));
vi.mock('../../credits/resolve-plan-model', () => ({
  PlanModelResolutionError: class extends Error {},
  resolvePlanModel: mocks.resolvePlanModel,
}));
vi.mock('./route-credits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route-credits')>()),
  performCreditPreflight: mocks.creditPreflight,
}));
vi.mock('./route-auth', () => ({
  authorizeAiWorkspace: async () => ({ ok: true, wsId: PERSONAL_WS_ID }),
  isInternalTuturuuuAiUser: async () => false,
  resolveAiRouteAuth: vi.fn(),
}));
vi.mock('./route-chat-resolution', () => ({
  moveTempFilesToThread: async () => null,
  resolveChatIdForUser: async () => ({ chatId: CHAT_ID }),
}));
vi.mock('./route-message-preparation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route-message-preparation')>()),
  extractLatestUserMessageContent: () => 'List three short tasks',
  persistLatestUserMessage: mocks.persistUserMessage,
  persistRequestScopedUserMessage: async () => null,
  prepareProcessedMessages: async () => ({
    processedMessages: mocks.processedMessages,
  }),
}));
vi.mock('./route-mira-runtime', () => ({
  prepareMiraRuntime: mocks.prepareMiraRuntime,
}));
vi.mock('./request-persistence-lease', () => ({
  beginAiPersistenceRequest: mocks.beginPersistence,
  createAiPersistenceFinisher: () => vi.fn(),
  releaseAiPersistenceRequest: vi.fn(),
}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: mocks.streamText,
}));

import { TOOL_LOOP_PROMPT_OVERHEAD_TOKENS } from './chat-step-budget';
import {
  createToolFirstModel,
  type PlanTier,
  preflightHoldBudget,
  readPlanDefaultModels,
  readPlanTierPolicies,
  settledTurnCredits,
} from './plan-default-budget-fixtures';
import { estimateProcessedMessagesInputTokens } from './route-credits';
import { createPOST } from './route';

const { streamText: realStreamText } =
  await vi.importActual<typeof import('ai')>('ai');

const stubTool = () =>
  tool({
    inputSchema: z.object({}).passthrough(),
    execute: async () => ({ ok: true }),
  });
const miraTools = {
  no_action_needed: stubTool(),
  search_tools: stubTool(),
  select_tools: stubTool(),
};

const tierPolicies = readPlanTierPolicies();
const tiers: PlanTier[] = ['FREE', 'PLUS', 'PRO'];
const cases = tiers.flatMap((tier) =>
  readPlanDefaultModels().flatMap((model) =>
    [2_000, 8_000, 20_000].flatMap((firstStepInputTokens) =>
      (['hold', 'payg'] as const).map((path) => ({
        tier,
        model,
        firstStepInputTokens,
        path,
      }))
    )
  )
);

async function captureMiraStreamOptions(body: Record<string, unknown> = {}) {
  const handler = createPOST({
    brokerPolicy: 'legacy-env',
    resolveAuth: async () => ({
      ok: true,
      supabase: {} as never,
      user: { email: 'qa@example.com', id: 'user-1' } as never,
    }),
  });
  const response = await handler(
    new Request('http://localhost/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({
        creditSource: 'personal',
        id: CHAT_ID,
        isMiraMode: true,
        messages: [{ parts: [{ text: 'hi', type: 'text' }], role: 'user' }],
        model: 'google/gemini-3.5-flash-lite',
        wsId: PERSONAL_WS_ID,
        ...body,
      }),
    }) as NextRequest
  );
  expect(response.status).toBe(200);
  return mocks.streamText.mock.calls[0]![0];
}

describe('Mira tool-first turns under each plan hold', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.processedMessages = [{ content: 'hi', role: 'user' }];
    mocks.prepareMiraRuntime.mockResolvedValue({
      miraSystemPrompt: 'You are Mira.',
      miraTools,
    });
    mocks.withAiMemory.mockResolvedValue({ modelId: 'mock' });
    mocks.streamText.mockReturnValue({
      toUIMessageStreamResponse: () => new Response('stream', { status: 200 }),
    });
  });

  it('covers the current plan defaults and tiers', () => {
    expect(readPlanDefaultModels().map((model) => model.id)).toEqual(
      expect.arrayContaining([
        'google/gemini-3.5-flash-lite',
        'google/gemini-3.1-flash-lite',
        'google/gemini-3.6-flash',
      ])
    );
    for (const tier of tiers) {
      expect(tierPolicies[tier]?.maxOutputTokens).toBeGreaterThan(0);
    }
  });

  it.each(cases)(
    '$tier $model.id ($path, $firstStepInputTokens input tokens) ends a no_action_needed turn with text within the hold',
    async ({ tier, model, firstStepInputTokens, path }) => {
      const hold = preflightHoldBudget(model, tierPolicies[tier], 50);
      mocks.resolvePlanModel.mockResolvedValue({
        allocationId: 'allocation',
        modelId: model.id,
        source: 'requested',
        tier,
      });
      mocks.creditPreflight.mockResolvedValue({
        ...hold,
        tier,
        allowNativeSearch: false,
        ...(path === 'hold' ? { reservationId: 'reservation-1' } : {}),
      });

      const options = await captureMiraStreamOptions();
      expect(options.maxOutputTokens).toBe(hold.cappedMaxOutput);
      const languageModel = createToolFirstModel({
        toolName: 'no_action_needed',
        firstStepInputTokens,
      });
      const result = realStreamText({
        model: languageModel,
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: options.maxOutputTokens,
        tools: options.tools,
        toolChoice: options.toolChoice,
        stopWhen: options.stopWhen,
        prepareStep: options.prepareStep,
      });

      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps[0]?.toolCalls.map((call) => call.toolName)).toEqual([
        'no_action_needed',
      ]);
      const finalCall = languageModel.doStreamCalls.at(-1)!;
      expect(finalCall.tools ?? []).toEqual([]);
      expect(finalCall.maxOutputTokens).toBeLessThanOrEqual(
        hold.cappedMaxOutput ?? Number.POSITIVE_INFINITY
      );
      expect(settledTurnCredits(steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );

  it.each(
    readPlanDefaultModels().flatMap((model) =>
      tiers.map((tier) => ({ model, tier }))
    )
  )(
    '$tier $model.id mobile request (personal credits, persistence id, long history) still answers in text',
    async ({ model, tier }) => {
      const history = Array.from({ length: 40 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `Earlier message ${index}: ${'lorem ipsum dolor '.repeat(40)}`,
      }));
      mocks.processedMessages = [...history, { role: 'user', content: 'hi' }];
      const estimated = estimateProcessedMessagesInputTokens(
        mocks.processedMessages
      );
      const hold = preflightHoldBudget(model, tierPolicies[tier], estimated);
      mocks.resolvePlanModel.mockResolvedValue({
        allocationId: 'allocation',
        modelId: model.id,
        source: 'requested',
        tier,
      });
      mocks.creditPreflight.mockResolvedValue({
        ...hold,
        tier,
        allowNativeSearch: false,
        reservationId: 'reservation-1',
      });

      const options = await captureMiraStreamOptions({
        creditSource: 'personal',
        persistenceRequestId: '3f1c5a52-6a5e-4c55-9a3b-2b8f1f8d2a10',
        messages: mocks.processedMessages.map((message) => ({
          parts: [{ text: message.content, type: 'text' }],
          role: message.role,
        })),
      });
      expect(mocks.creditPreflight).toHaveBeenCalledWith(
        expect.objectContaining({
          estimatedInputTokens: estimated,
          reserveToolLoopAnswer: true,
        })
      );
      const languageModel = createToolFirstModel({
        toolName: 'no_action_needed',
        firstStepInputTokens: estimated + TOOL_LOOP_PROMPT_OVERHEAD_TOKENS,
      });
      const result = realStreamText({
        model: languageModel,
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: options.maxOutputTokens,
        tools: options.tools,
        toolChoice: options.toolChoice,
        stopWhen: options.stopWhen,
        prepareStep: options.prepareStep,
      });

      expect((await result.text).length).toBeGreaterThan(0);
      expect(languageModel.doStreamCalls.at(-1)?.tools ?? []).toEqual([]);
      expect(settledTurnCredits(await result.steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );

  it.each(
    tiers.flatMap((tier) =>
      readPlanDefaultModels().flatMap((model) =>
        (['hold', 'payg'] as const).map((path) => ({ tier, model, path }))
      )
    )
  )(
    '$tier $model.id ($path) runs a three-tool chain, then answers within the hold',
    async ({ tier, model, path }) => {
      const hold = preflightHoldBudget(model, tierPolicies[tier], 50);
      mocks.resolvePlanModel.mockResolvedValue({
        allocationId: 'allocation',
        modelId: model.id,
        source: 'requested',
        tier,
      });
      mocks.creditPreflight.mockResolvedValue({
        ...hold,
        tier,
        allowNativeSearch: false,
        ...(path === 'hold' ? { reservationId: 'reservation-1' } : {}),
      });

      const options = await captureMiraStreamOptions();
      const script = ['search_tools', 'select_tools', 'search_tools'];
      const languageModel = createToolFirstModel({
        toolName: 'search_tools',
        firstStepInputTokens: 8_000,
        script,
      });
      const result = realStreamText({
        model: languageModel,
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: options.maxOutputTokens,
        tools: options.tools,
        toolChoice: options.toolChoice,
        stopWhen: options.stopWhen,
        prepareStep: options.prepareStep,
      });

      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps.map((step) => step.toolCalls[0]?.toolName)).toEqual([
        ...script,
        undefined,
      ]);
      expect(settledTurnCredits(steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );
});
