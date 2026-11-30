import { tool } from 'ai';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  defaultsByTier,
  getCatalogPrices,
  miraCompatibilityDefaultsByTier,
  toolFirstModel,
} from '../../test-fixtures/tool-first';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const CHAT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const QUESTION = 'Read my tasks.';
const REPLY = 'Focus on the saved task.';
const TOOL_RESULT = { title: 'Saved task' };

const f = vi.hoisted(() => ({
  admin: vi.fn(),
  checks: vi.fn(),
  deduct: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  insert: vi.fn(),
  tier: vi.fn(),
  memory: vi.fn(),
  runtime: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: f.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceTier: f.tier,
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.checks,
  deductAiCredits: f.deduct,
  recordUnbilledAiCharge: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/reservations', () => ({
  reserveFixedAiCredits: f.reserve,
  settleMeteredAiCreditReservation: f.settle,
  commitFixedAiCreditReservation: vi.fn(),
  releaseFixedAiCreditReservation: f.release,
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}));
vi.mock('../ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('../../memory', () => ({ withAiMemory: f.memory }));
vi.mock('./route-auth', () => ({
  authorizeAiWorkspace: async () => ({ ok: true, wsId: WS_ID }),
  isInternalTuturuuuAiUser: async () => false,
  resolveAiRouteAuth: vi.fn(),
}));
vi.mock('./route-chat-resolution', () => ({
  moveTempFilesToThread: async () => null,
  resolveChatIdForUser: async () => ({ chatId: CHAT_ID }),
}));
vi.mock('./route-message-preparation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route-message-preparation')>()),
  prepareProcessedMessages: async () => ({
    processedMessages: [{ role: 'user', content: QUESTION }],
  }),
  persistLatestUserMessage: async () => null,
}));
vi.mock('./route-mira-runtime', () => ({ prepareMiraRuntime: f.runtime }));

import { createPOST } from './route';

const fetch = vi.fn(async () => {
  throw new Error('Unexpected provider network request');
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetch);
  f.reserve.mockResolvedValue({ success: true, reservationId: 'hold' });
  f.settle.mockResolvedValue({ success: true });
  f.deduct.mockResolvedValue({ success: true });
  f.insert.mockReturnValue({
    select: () => ({ single: async () => ({ data: { id: 'reply' } }) }),
  });
  f.runtime.mockResolvedValue({
    miraTools: {
      get_my_tasks: tool({
        inputSchema: z.object({}),
        execute: async () => TOOL_RESULT,
      }),
    },
    prepareMiraDiscoveryStep: () => ({ activeTools: ['get_my_tasks'] }),
  });
});

afterEach(() => vi.unstubAllGlobals());

type Plan = (typeof defaultsByTier)[number];

async function turn(
  { tier, modelId }: Plan,
  {
    text = REPLY,
    inputTokens = 1,
    payg = false,
    requested = false,
    maxOutputTokens = 64,
  } = {}
) {
  const model = toolFirstModel({
    modelId,
    toolName: 'get_my_tasks',
    text,
    inputTokens,
  });
  const planDefault = defaultsByTier.find(
    (plan) => plan.tier === tier
  )!.modelId;
  const catalogRows = [...new Set([modelId, planDefault])].map((id) => ({
    id,
    is_enabled: true,
    type: 'language',
    ...getCatalogPrices(id),
  }));
  const query = (data: unknown) => ({
    select: () => query(data),
    eq: () => query(data),
    or: () => query(data),
    limit: () => query(data),
    maybeSingle: async () => ({ data }),
    in: async (_field: string, ids: string[]) => ({
      data: catalogRows.filter(({ id }) => ids.includes(id)),
    }),
  });
  f.admin.mockResolvedValue({
    from: (table: string) => {
      if (table === 'ai_chat_messages') return { insert: f.insert };
      if (table === 'ai_credit_plan_allocations')
        return query({
          id: 'catalog-allocation',
          tier,
          default_language_model: planDefault,
          allowed_models: catalogRows.map(({ id }) => id),
          markup_multiplier: 1,
          daily_limit: null,
          max_requests_per_day: null,
        });
      throw new Error(`Unexpected table: ${table}`);
    },
    schema: () => ({ from: () => query(catalogRows[0]) }),
    rpc: async (name: string) => {
      if (name === '_get_active_payg_credits') return { data: 100 };
      throw new Error(`Unexpected RPC: ${name}`);
    },
  });
  f.tier.mockResolvedValue(tier);
  f.checks.mockResolvedValue({
    allowed: true,
    tier,
    maxOutputTokens,
    remainingCredits: 100,
  });
  if (payg) {
    f.reserve.mockResolvedValue({
      success: false,
      remainingCredits: 0,
      errorCode: 'INSUFFICIENT_CREDITS',
    });
  }
  f.memory.mockResolvedValue(model);

  const post = createPOST({
    brokerPolicy: 'legacy-env',
    resolveAuth: async () =>
      ({ ok: true, supabase: {}, user: { id: USER_ID } }) as never,
  });
  const response = await post(
    new Request('http://localhost/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({
        id: CHAT_ID,
        wsId: WS_ID,
        isMiraMode: true,
        ...(requested ? { model: modelId } : {}),
        messages: [{ role: 'user', parts: [{ type: 'text', text: QUESTION }] }],
      }),
    }) as NextRequest
  );
  const body = await response.text();
  expect(response.status, body).toBe(200);
  const events = body
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map(
      (line) =>
        JSON.parse(line.slice(6)) as {
          type: string;
          delta?: string;
          errorText?: string;
        }
    );
  return { events, model };
}

function expectToolResult(model: ReturnType<typeof toolFirstModel>) {
  expect(model.doStreamCalls).toHaveLength(2);
  expect(model.doStreamCalls[1]?.prompt).toContainEqual({
    role: 'tool',
    content: [
      expect.objectContaining({
        toolCallId: 'first-step',
        output: { type: 'json', value: TOOL_RESULT },
      }),
    ],
  });
}

const chatModelsByTier = [
  ...defaultsByTier.map((plan) => ({ ...plan, requested: false })),
  ...miraCompatibilityDefaultsByTier.map((plan) => ({
    ...plan,
    requested: true,
  })),
];

it.each(chatModelsByTier)(
  '$tier $modelId: streams and settles a reply after a tool',
  async (plan) => {
    const { model, events } = await turn(plan, {
      requested: plan.requested,
      maxOutputTokens: 50,
    });
    expectToolResult(model);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'text-delta', delta: REPLY })
    );
    expect(f.insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content: REPLY })
    );
    expect(f.reserve).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modelId: plan.modelId,
        amount: expect.any(Number),
      }),
      expect.anything()
    );
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      'hold',
      expect.objectContaining({ inputTokens: 2, outputTokens: 2 }),
      expect.anything()
    );
    expect(f.deduct).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  }
);

const paidPlans = chatModelsByTier.filter(({ tier }) => tier !== 'FREE');

it.each(paidPlans)(
  '$tier $modelId: charges a PAYG reply once when an included-credit hold is unavailable',
  async (plan) => {
    const { model, events } = await turn(plan, {
      payg: true,
      requested: plan.requested,
      maxOutputTokens: 50,
    });
    expectToolResult(model);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'text-delta', delta: REPLY })
    );
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.deduct).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modelId: plan.modelId,
        inputTokens: 2,
        outputTokens: 2,
      })
    );
  }
);

it.each(miraCompatibilityDefaultsByTier)(
  '$tier $modelId: leaves room for synthesis at a 64-token output cap',
  async (plan) => {
    const { model, events } = await turn(plan, { requested: true });
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledOnce();
    expectToolResult(model);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'text-delta', delta: REPLY })
    );
  }
);

it.each(miraCompatibilityDefaultsByTier.filter(({ tier }) => tier !== 'FREE'))(
  '$tier $modelId: leaves room for PAYG synthesis at a 64-token output cap',
  async (plan) => {
    const { model, events } = await turn(plan, { requested: true, payg: true });
    expect(f.deduct).toHaveBeenCalledOnce();
    expectToolResult(model);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'text-delta', delta: REPLY })
    );
  }
);

it('offers a follow-up after an affordable tool step with realistic prompt usage', async () => {
  const { model, events } = await turn(paidPlans[0]!, {
    inputTokens: 512,
    payg: true,
  });
  expectToolResult(model);
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'text-delta', delta: REPLY })
  );
});

it('emits text or an error if synthesis after a tool is empty', async () => {
  const { model, events } = await turn(defaultsByTier[0]!, { text: '' });
  expectToolResult(model);
  expect(f.settle).toHaveBeenCalledOnce();
  expect(
    events.some((event) => event.delta?.trim() || event.errorText?.trim())
  ).toBe(true);
});
