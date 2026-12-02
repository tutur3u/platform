import { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import type { AiCredential } from '@tuturuuu/ai/routing';
import { AI_BROKER_DISPATCH_HEADER } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { beforeEach, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => ({
  start: vi.fn(),
  settle: vi.fn(),
  price: vi.fn(),
  step: vi.fn(),
  admin: vi.fn(),
  recovery: vi.fn(),
  readRun: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: ledger.admin,
}));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
const getCloudflareContext = vi.hoisted(() => vi.fn());
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext }));
vi.mock('../../call/server/room-chat-billing-receipt', async (original) => ({
  ...(await original<
    typeof import('../../call/server/room-chat-billing-receipt')
  >()),
  privateChatRecoveryAvailable: ledger.recovery,
}));
vi.mock('./refusals', () => ({
  meetAiRefusal: async ({ code }: { code: string }) => ({ code }),
}));
vi.mock('../../call/lib/call-access', () => ({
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
vi.mock('@tuturuuu/ai/studio/metering', () => ({
  beginAiStudioRun: ledger.start,
  settleAiStudioRun: ledger.settle,
  calculateAiStudioUsageCost: ledger.price,
  recordAiStudioRunStep: ledger.step,
}));

import { billMeetChat } from '../../call/server/chat-billing';
import { meetProviderFailure } from './meet-ai-provider-failure';
import {
  executeMeetAiCandidates,
  trackMeetProviderRequest,
} from './meet-ai-routing';

const credential: AiCredential = {
  ok: true,
  billing: 'credits',
  provider: 'google',
  source: 'platform',
  keyRef: 'platform:fixture',
  providerOptions: { apiKey: 'unused-test-placeholder' },
};
const model = (id: string) => ({
  id,
  providerModelId: id,
  inputPricePerToken: 0,
  outputPricePerToken: 0,
  cacheReadPricePerToken: null,
  tieredPricing: false,
});
const models = [model('google/first'), model('google/second')];
const request = {
  userId: 'asker',
  workspaceId: 'meeting-payer',
  meetingId: 'room',
  feature: 'meet_private_chat' as const,
  requestId: 'turn',
  resolve: async () => credential,
};

beforeEach(() => {
  vi.resetAllMocks();
  ledger.recovery.mockResolvedValue('ready');
  ledger.readRun.mockResolvedValue({
    data: { id: 'first', status: 'failed', billed_credits: 0 },
  });
  const query = {
    from: () => query,
    select: () => query,
    eq: () => query,
    in: () => query,
    is: () => query,
    update: () => query,
    maybeSingle: ledger.readRun,
  };
  ledger.admin.mockResolvedValue({ schema: () => query });
  ledger.start
    .mockResolvedValueOnce({ runId: 'first', reservationId: 'first-hold' })
    .mockResolvedValueOnce({ runId: 'second', reservationId: 'second-hold' });
  ledger.settle.mockResolvedValue(undefined);
  ledger.price.mockResolvedValue({ billedCredits: 3, providerCostUsd: 0.001 });
  ledger.step.mockResolvedValue(undefined);
});

it('uses the Google environment credential when the Worker has no broker', async () => {
  getCloudflareContext.mockResolvedValue({
    env: { GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-google-key' },
  });
  const attempt = vi.fn(
    async ({ credential }: { credential: AiCredential }) =>
      credential.providerOptions.apiKey
  );
  await expect(
    executeMeetAiCandidates(models, { ...request, resolve: undefined }, attempt)
  ).resolves.toEqual({ result: 'fixture-google-key' });
  expect(attempt).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      credential: expect.objectContaining({
        provider: 'google',
        source: 'environment',
        billing: 'credits',
      }),
    })
  );
});

it('requires broker credentials even if a bound broker reports unmanaged', async () => {
  const resolveAiProvider = vi.fn(async () => ({
    status: 'ok',
    resolution: { platform: { state: 'unmanaged' } },
  }));
  getCloudflareContext.mockResolvedValue({
    env: {
      GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-google-key',
      AI_PROVIDER_BROKER: { fetch: vi.fn(), resolveAiProvider },
    },
  });
  const attempt = vi.fn();
  await expect(
    executeMeetAiCandidates(
      models,
      {
        ...request,
        resolve: undefined,
        environmentKey: 'fixture-explicit-key',
        maxCandidates: 1,
      },
      attempt
    )
  ).rejects.toMatchObject({ code: 'provider_not_configured' });
  expect(resolveAiProvider).toHaveBeenCalledOnce();
  expect(attempt).not.toHaveBeenCalled();
});

it('requires the broker when the Worker flag is on and the binding is missing', async () => {
  getCloudflareContext.mockResolvedValue({
    env: {
      AI_BYOK_ENABLED: 'true',
      GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-google-key',
    },
  });
  const attempt = vi.fn();
  await expect(
    executeMeetAiCandidates(
      models,
      { ...request, resolve: undefined, maxCandidates: 1 },
      attempt
    )
  ).rejects.toMatchObject({ code: 'provider_not_configured' });
  expect(attempt).not.toHaveBeenCalled();
  expect(ledger.start).not.toHaveBeenCalled();
});

it('uses one extra receipt after a confirmed pre-send failure and charges only the successful attempt', async () => {
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(meetProviderFailure({ status: 502 }, true))
    .mockResolvedValueOnce({
      text: 'Answer',
      costUsd: 0.001,
      searchCount: 0,
      usage: { available: true, inputTokens: 4, outputTokens: 8 },
    });
  const result = await executeMeetAiCandidates(models, request, (candidate) =>
    billMeetChat(
      {
        ...candidate,
        meetingId: request.meetingId,
        userId: request.userId,
        workspaceId: request.workspaceId,
        maxOutputTokens: 100,
        inputBudget: 100,
        remainingCredits: 10,
        allowSearch: false,
        privateChat: true,
        finalizePrivateChat: async (settlement) => {
          await ledger.settle(settlement);
          return settlement.status === 'succeeded' ? 'succeeded' : 'failed';
        },
      },
      invoke
    )
  );
  expect(result.notices).toEqual(['model_fallback_used']);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(
    ledger.start.mock.calls.map(([entry]) => [
      entry.workspaceId,
      entry.requestId,
      entry.idempotencyKey,
    ])
  ).toEqual([
    ['meeting-payer', 'turn:attempt-0', 'turn:attempt-0'],
    ['meeting-payer', 'turn:attempt-1', 'turn:attempt-1'],
  ]);
  expect(
    ledger.settle.mock.calls.map(([entry]) => [
      entry.runId,
      entry.actualCredits,
    ])
  ).toEqual([
    ['first', 0],
    ['second', 3],
  ]);
});

it.each([
  [502, 'uncertain'],
  [502, 'not_sent'],
  [502, null],
  [400, null],
  [401, null],
  [401, 'unexpected'],
  [401, 'rejected_no_charge'],
  [403, null],
  [404, null],
  [409, null],
  [429, null],
  [429, 'rejected_no_charge'],
  [200, null],
] as const)(
  'retries HTTP %i only with confirmed absence of provider charges (%s)',
  async (status, dispatch) => {
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('invalid JSON', {
          status,
          headers:
            dispatch === null ? {} : { [AI_BROKER_DISPATCH_HEADER]: dispatch },
        })
      )
      .mockResolvedValueOnce(new Response('answer'));
    const routed = executeMeetAiCandidates(models, request, (candidate) =>
      billMeetChat(
        {
          ...candidate,
          userId: request.userId,
          workspaceId: request.workspaceId,
          maxOutputTokens: 100,
          inputBudget: 100,
          remainingCredits: 10,
          allowSearch: false,
          finalizePrivateChat: async (settlement) => {
            await ledger.settle(settlement);
            return settlement.status === 'succeeded' ? 'succeeded' : 'failed';
          },
        },
        async () => {
          const tracker = trackMeetProviderRequest(upstream);
          const response = await tracker.fetch('https://provider.example');
          try {
            if (!response.ok) throw response;
            if (status === 200) await response.json();
          } catch (error) {
            throw meetProviderFailure(
              error,
              tracker.beforeOutput(),
              tracker.dispatchUncertain()
            );
          }
          return {
            text: await response.text(),
            costUsd: 0.001,
            searchCount: 0,
            usage: { available: true, inputTokens: 4, outputTokens: 8 },
          };
        }
      )
    );
    if (
      dispatch === 'not_sent' ||
      (status === 401 && dispatch === 'rejected_no_charge')
    ) {
      await expect(routed).resolves.toMatchObject({
        notices: ['model_fallback_used'],
      });
      expect(upstream).toHaveBeenCalledTimes(2);
      expect(
        ledger.settle.mock.calls.map(([entry]) => entry.actualCredits)
      ).toEqual([0, 3]);
    } else {
      await expect(routed).rejects.toMatchObject({
        code: status === 429 ? 'rate_limited' : 'model_unavailable',
      });
      expect(upstream).toHaveBeenCalledOnce();
      expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 'failed',
          actualCredits: ledger.start.mock.calls[0]?.[0].reservedCredits,
          metadata: expect.objectContaining({
            usage_source: 'unpriced_partial',
          }),
        })
      );
    }
  }
);

it('aborts the chat loop after uncertain Search and keeps the same reservation', async () => {
  const upstream = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'google_search', args: {} } }],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
      })
    )
    .mockResolvedValueOnce(
      Response.json(
        { code: 'provider_unavailable', dispatch: 'uncertain' },
        { status: 502, headers: { [AI_BROKER_DISPATCH_HEADER]: 'uncertain' } }
      )
    );
  const tracker = trackMeetProviderRequest(upstream);
  const searchModels = [
    {
      ...model('google/gemini-3.1-flash-lite'),
      providerModelId: 'gemini-3.1-flash-lite',
    },
    models[1]!,
  ];
  await expect(
    executeMeetAiCandidates(searchModels, request, (attempt) =>
      billMeetChat(
        {
          ...attempt,
          userId: request.userId,
          workspaceId: request.workspaceId,
          maxOutputTokens: 100,
          inputBudget: 100,
          remainingCredits: 10,
          allowSearch: true,
        },
        async (allowSearch) =>
          answerMeetChat(
            [],
            100,
            'What is the capital of France?',
            attempt.model,
            {
              title: 'Synthetic room',
              observedAt: '2026-11-30T00:00:00Z',
              timezone: 'UTC',
              participantCount: 0,
              deviceCount: 0,
              participants: [],
            },
            {
              allowSearch,
              provider: {
                ...credential.providerOptions,
                fetch: tracker.fetch,
                signal: tracker.signal,
              },
            }
          ).catch((cause: unknown) => {
            throw meetProviderFailure(
              cause,
              tracker.beforeOutput(),
              tracker.dispatchUncertain()
            );
          })
      )
    )
  ).rejects.toMatchObject({ code: 'model_unavailable' });
  expect(upstream).toHaveBeenCalledTimes(2);
  const searchRequest = JSON.parse(String(upstream.mock.calls[1]?.[1]?.body));
  expect(searchRequest.tools).toContainEqual(
    expect.objectContaining({ googleSearch: expect.anything() })
  );
  expect(tracker.signal.aborted).toBe(true);
  await expect(tracker.fetch('https://provider.example')).rejects.toMatchObject(
    {
      name: 'AbortError',
    }
  );
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(ledger.start).toHaveBeenCalledOnce();
  expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      status: 'failed',
      actualCredits: ledger.start.mock.calls[0]?.[0].reservedCredits,
    })
  );
});

it('never tries the next model when the first hold is uncertain', async () => {
  ledger.settle.mockRejectedValue(new Error('ledger unavailable'));
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(meetProviderFailure({ status: 429 }, true));
  await expect(
    executeMeetAiCandidates(models, request, (candidate) =>
      billMeetChat(
        {
          ...candidate,
          userId: request.userId,
          workspaceId: request.workspaceId,
          maxOutputTokens: 100,
          inputBudget: 100,
          remainingCredits: 10,
          allowSearch: false,
        },
        invoke
      )
    )
  ).rejects.toBeDefined();
  expect(invoke).toHaveBeenCalledOnce();
  expect(ledger.start).toHaveBeenCalledOnce();
});

it('stops after provider output even when the failed run settles for zero', async () => {
  const attempt = vi.fn(async () => {
    const error = meetProviderFailure({ status: 429 }, true);
    error.zeroSettlementConfirmed = true;
    throw error;
  });
  await expect(
    executeMeetAiCandidates(
      models,
      {
        ...request,
        outputStarted: () => true,
      },
      attempt
    )
  ).rejects.toMatchObject({ code: 'rate_limited' });
  expect(attempt).toHaveBeenCalledOnce();
});

it('stops before a second ledger attempt when the payer is revoked', async () => {
  const revoked = Object.assign(new Error('Credit source revoked'), {
    code: 'credit_source_revoked',
  });
  const revalidatePayer = vi
    .fn<() => Promise<void>>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(revoked);
  const attempt = vi.fn(async () => {
    const failure = meetProviderFailure({ status: 429 }, true);
    failure.zeroSettlementConfirmed = true;
    throw failure;
  });
  await expect(
    executeMeetAiCandidates(models, { ...request, revalidatePayer }, attempt)
  ).rejects.toMatchObject({ code: 'credit_source_revoked' });
  expect(revalidatePayer).toHaveBeenCalledTimes(2);
  expect(attempt).toHaveBeenCalledOnce();
});

it('keeps an in-flight broker request uncertain until a confirmed no-charge response', async () => {
  const response = Promise.withResolvers<Response>();
  const tracked = trackMeetProviderRequest(() => response.promise);
  const pending = tracked.fetch('https://provider.invalid');
  expect(tracked.beforeOutput()).toBe(false);
  expect(tracked.dispatchUncertain()).toBe(true);
  expect(tracked.confirmedNoCharge()).toBe(false);
  response.resolve(
    new Response(null, {
      status: 403,
      headers: { [AI_BROKER_DISPATCH_HEADER]: 'rejected_no_charge' },
    })
  );
  await pending;
  expect(tracked.beforeOutput()).toBe(true);
  expect(tracked.dispatchUncertain()).toBe(false);
  expect(tracked.confirmedNoCharge()).toBe(true);
});

it.each(['expiry wins', 'missing recovery'] as const)(
  'refuses a broker rejection without a second reservation when %s',
  async (scenario) => {
    const missing = scenario === 'missing recovery';
    if (missing) ledger.recovery.mockResolvedValue('missing');
    else {
      ledger.readRun.mockResolvedValue({
        data: { id: 'first', status: 'failed', billed_credits: 3 },
      });
      ledger.price.mockResolvedValueOnce({
        billedCredits: 3,
        providerCostUsd: 0,
      });
      ledger.price.mockResolvedValueOnce({
        billedCredits: 0,
        providerCostUsd: 0,
      });
    }
    const generate = vi.fn(async (_allowSearch, checkpoint) => {
      await checkpoint?.beforeDispatch();
      throw meetProviderFailure({ status: 502 }, true, false, true);
    });
    await expect(
      executeMeetAiCandidates(models, request, (candidate) =>
        billMeetChat(
          {
            ...candidate,
            userId: request.userId,
            workspaceId: request.workspaceId,
            privateChat: true,
            maxOutputTokens: 100,
            inputBudget: 100,
            remainingCredits: 10,
            allowSearch: false,
            finalizePrivateChat: async () => 'failed',
          },
          generate
        )
      )
    ).rejects.toMatchObject({ code: 'model_unavailable' });
    expect(ledger.start).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledOnce();
    if (missing) expect(ledger.readRun).not.toHaveBeenCalled();
  }
);
