import { NextRequest } from 'next/server';
import { tool } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createChatReservationSettlement: vi.fn(),
  deductAiCredits: vi.fn(),
  estimateProcessedMessagesInputTokens: vi.fn(),
  gateway: vi.fn(),
  getPermissions: vi.fn(),
  google: vi.fn(),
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

import {
  createToolFirstModel,
  type PlanTier,
  preflightHoldBudget,
  readPlanDefaultModels,
  readPlanTierPolicies,
  settledTurnCredits,
} from '../chat/google/plan-default-budget-fixtures';
import { createPOST, type MindRouteCallbacks } from './route';

const { stepCountIs: realStepCountIs, streamText: realStreamText } =
  await vi.importActual<typeof import('ai')>('ai');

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

const stubTools = (tools: Record<string, unknown>) =>
  Object.fromEntries(
    Object.keys(tools).map((name) => [
      name,
      tool({
        inputSchema: z.object({}).passthrough(),
        execute: async () => ({ ok: true }),
      }),
    ])
  );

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

describe('Mind tool-first turns under each plan hold', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({});
    mocks.createChatReservationSettlement.mockReturnValue({
      release: mocks.releaseReservation,
      settle: mocks.settleReservation,
    });
    mocks.estimateProcessedMessagesInputTokens.mockReturnValue(50);
    mocks.google.mockImplementation((modelId: string) => ({
      modelId,
      provider: 'google',
    }));
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn(() => false),
    });
    mocks.prepareProcessedMessages.mockResolvedValue({
      processedMessages: [{ content: 'hi', role: 'user' }],
    });
    mocks.stepCountIs.mockImplementation(realStepCountIs);
    mocks.streamText.mockReturnValue({
      toUIMessageStreamResponse: () => new Response('stream ok'),
    });
  });

  it.each(cases)(
    '$tier $model.id ($path, $firstStepInputTokens input tokens) ends a tool-first turn with text within the hold',
    async ({ tier, model, firstStepInputTokens, path }) => {
      const hold = preflightHoldBudget(model, tierPolicies[tier], 50);
      mocks.resolvePlanModel.mockResolvedValue({
        allocationId: 'allocation',
        modelId: model.id,
        source: 'requested',
        tier,
      });
      mocks.performCreditPreflight.mockResolvedValue({
        ...hold,
        tier,
        ...(path === 'hold' ? { reservationId: 'reservation-1' } : {}),
      });

      const response = await createPOST(createAcceptedCallbacks())(
        createRequest({
          boardId: null,
          messages: [{ parts: [{ text: 'hi', type: 'text' }], role: 'user' }],
          model: model.id,
          threadId: '00000000-0000-4000-8000-000000000001',
          wsId: 'personal',
        })
      );
      expect(response.status).toBe(200);
      const options = mocks.streamText.mock.calls[0]![0];
      expect(options.maxOutputTokens).toBe(hold.cappedMaxOutput);

      const tools = stubTools(options.tools);
      const languageModel = createToolFirstModel({
        toolName: 'search_mind_nodes',
        firstStepInputTokens,
      });
      const result = realStreamText({
        model: languageModel,
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: options.maxOutputTokens,
        tools,
        stopWhen: options.stopWhen,
        prepareStep: options.prepareStep,
      });

      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps[0]?.toolCalls.map((call) => call.toolName)).toEqual([
        'search_mind_nodes',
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
      mocks.performCreditPreflight.mockResolvedValue({
        ...hold,
        tier,
        ...(path === 'hold' ? { reservationId: 'reservation-1' } : {}),
      });

      const response = await createPOST(createAcceptedCallbacks())(
        createRequest({
          boardId: null,
          messages: [{ parts: [{ text: 'hi', type: 'text' }], role: 'user' }],
          model: model.id,
          threadId: '00000000-0000-4000-8000-000000000001',
          wsId: 'personal',
        })
      );
      expect(response.status).toBe(200);
      const options = mocks.streamText.mock.calls[0]![0];
      const script = [
        'search_mind_nodes',
        'get_mindboard_snapshot',
        'load_mind_neighborhood',
      ];
      const languageModel = createToolFirstModel({
        toolName: 'search_mind_nodes',
        firstStepInputTokens: 8_000,
        script,
      });
      const result = realStreamText({
        model: languageModel,
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: options.maxOutputTokens,
        tools: stubTools(options.tools),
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
