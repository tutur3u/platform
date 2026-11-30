import { beforeEach, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  eq: vi.fn(),
  in: vi.fn(),
  is: vi.fn(),
  maybeSingle: vi.fn(),
  select: vi.fn(),
  update: vi.fn(),
  rpc: vi.fn(),
}));
const settle = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('./room-service', () => ({
  callRoomService: vi.fn(async () => ({ expiresInMs: 120_000, current: true })),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ from: () => database, rpc: database.rpc }),
  }),
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({ settleAiStudioRun: settle }));

import { roomMiraProviderFetch } from '../../live-assistant/server/room-mira-provider-fetch';
import {
  privateChatRecoveryAvailable,
  readRoomChatBilling,
  reconcileRoomChatBilling,
  roomBillingRequestId,
  roomChatRecoveryAvailable,
  stageRoomChatBilling,
  trackRoomChatBilling,
} from './room-chat-billing-receipt';

const key = {
  meetingId: 'room',
  messageId: 'question',
  requesterId: 'guest',
  actorId: 'host',
  workspaceId: 'hosting-workspace',
};
const runId = '8b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

beforeEach(() => {
  vi.resetAllMocks();
  settle.mockResolvedValue(undefined);
  for (const method of [
    database.eq,
    database.in,
    database.is,
    database.select,
    database.update,
  ])
    method.mockReturnValue(database);
});

it('stages billing before settlement and recovers the exact run after losing a response', async () => {
  database.maybeSingle
    .mockResolvedValueOnce({ data: { id: runId } })
    .mockResolvedValueOnce({
      data: {
        id: runId,
        metadata: {
          meet_room_settlement: {
            runId,
            status: 'succeeded',
            actualCredits: 3,
          },
        },
      },
    })
    .mockResolvedValueOnce({ data: { status: 'running', reserved_credits: 8 } })
    .mockResolvedValueOnce({
      data: { status: 'succeeded', reserved_credits: 8 },
    });
  settle.mockRejectedValue(new Error('Settlement response lost'));
  const intent = await stageRoomChatBilling(key, {
    runId,
    status: 'succeeded',
    actualCredits: 3,
  });
  expect(database.update).toHaveBeenCalledWith({
    metadata: { meet_room_settlement: intent },
  });
  expect(settle).not.toHaveBeenCalled();
  expect(await readRoomChatBilling(key)).toEqual(intent);
  expect(await reconcileRoomChatBilling(key, intent)).toBe('succeeded');
  expect(database.eq).toHaveBeenCalledWith('id', runId);
  expect(database.eq).toHaveBeenCalledWith(
    'request_id',
    roomBillingRequestId(key)
  );
  expect(database.eq).toHaveBeenCalledWith('actor_id', key.actorId);
  expect(database.eq).toHaveBeenCalledWith('ws_id', key.workspaceId);
  expect(settle).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      runId,
      actualCredits: 3,
      status: 'succeeded',
    })
  );
});

it('keeps an unsettled failed answer pending and never exceeds the hold', async () => {
  database.maybeSingle.mockResolvedValue({
    data: { status: 'reserved', reserved_credits: 2 },
  });
  expect(
    await reconcileRoomChatBilling(key, {
      runId,
      status: 'failed',
      actualCredits: 3,
    })
  ).toBe('pending');
  expect(settle).not.toHaveBeenCalled();
  expect(
    await reconcileRoomChatBilling(key, {
      runId,
      status: 'failed',
      actualCredits: 2,
    })
  ).toBe('pending');
  expect(settle).toHaveBeenCalledTimes(1);
});

it('recovers a terminal run receipt without requiring an active reservation', async () => {
  const receipt = { runId, status: 'succeeded', actualCredits: 3 };
  database.maybeSingle
    .mockResolvedValueOnce({
      data: { id: runId, metadata: { meet_room_settlement: receipt } },
    })
    .mockResolvedValueOnce({ data: { status: 'succeeded' } });
  const intent = await readRoomChatBilling(key);
  expect(intent).toEqual(receipt);
  expect(database.in).not.toHaveBeenCalled();
  expect(await reconcileRoomChatBilling(key, intent!)).toBe('succeeded');
  expect(settle).not.toHaveBeenCalled();
});

const model = {
  id: 'google/gemini-3.5-flash-lite',
  providerModelId: 'gemini-3.5-flash-lite',
  inputPricePerToken: 0.3 / 1e6,
  outputPricePerToken: 2.5 / 1e6,
  cacheReadPricePerToken: null,
  tieredPricing: false,
};
const url = 'https://generativelanguage.googleapis.com/v1beta/models/x';

it('leaves a durable dispatch marker if the Worker disappears during transport', async () => {
  database.maybeSingle.mockResolvedValue({ data: { id: runId } });
  const tracker = trackRoomChatBilling(key, runId, { app: 'meet' });
  let signalDispatch!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    signalDispatch = resolve;
  });
  const upstream = vi.fn(() => {
    signalDispatch();
    // The Worker never receives a response and cannot run settlement.
    return new Promise<Response>(() => {});
  });
  const provider = roomMiraProviderFetch(
    {} as never,
    key.messageId,
    model,
    upstream,
    tracker
  );

  void provider.fetch(url);
  await dispatched;
  expect(database.update).toHaveBeenCalledExactlyOnceWith({
    metadata: {
      app: 'meet',
      provider_dispatched: true,
      meet_room_step_pending: true,
    },
  });
  expect(database.eq).toHaveBeenCalledWith('id', runId);
  expect(database.update.mock.invocationCallOrder[0]).toBeLessThan(
    upstream.mock.invocationCallOrder[0]!
  );
  expect(settle).not.toHaveBeenCalled();
});

it('writes one cumulative usage observation per completed provider step', async () => {
  database.maybeSingle.mockResolvedValue({ data: { id: runId } });
  const tracker = trackRoomChatBilling(key, runId, {});
  const upstream = vi.fn(async () =>
    Response.json({
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
    })
  );
  const provider = roomMiraProviderFetch(
    {} as never,
    key.messageId,
    model,
    upstream,
    tracker
  );

  await provider.fetch(url);
  await provider.fetch(url);
  expect(database.update).toHaveBeenCalledTimes(4);
  expect(database.update).toHaveBeenNthCalledWith(2, {
    metadata: {
      provider_dispatched: true,
      meet_room_step_pending: false,
      meet_room_observed_usage: {
        inputTokens: 10,
        outputTokens: 2,
        searchCount: 0,
      },
    },
  });
  expect(database.update).toHaveBeenNthCalledWith(4, {
    metadata: {
      provider_dispatched: true,
      meet_room_step_pending: false,
      meet_room_observed_usage: {
        inputTokens: 20,
        outputTokens: 4,
        searchCount: 0,
      },
    },
  });
  expect(settle).not.toHaveBeenCalled();
});

const recoveryProbes = [
  {
    audience: 'attendee',
    probe: roomChatRecoveryAvailable,
    rpc: 'meet_attendee_settlement_capability',
    current: 'attendee-settlement-v2',
  },
  {
    audience: 'private',
    probe: privateChatRecoveryAvailable,
    rpc: 'meet_private_settlement_capability',
    current: 'private-settlement-v1',
  },
] as const;

for (const { audience, probe, rpc, current } of recoveryProbes) {
  it.each([
    ['missing function', { data: null, error: { code: 'PGRST202' } }, false],
    ['function not found', { data: null, error: { code: '42883' } }, false],
    ['old version', { data: 'stale-settlement-version', error: null }, false],
    ['provider error', { data: null, error: { code: 'XX000' } }, false],
    ['current version', { data: current, error: null }, true],
  ] as const)(
    `checks ${audience} recovery readiness for %s`,
    async (_state, result, available) => {
      const abortSignal = vi.fn().mockResolvedValue(result);
      database.rpc.mockReturnValue({ abortSignal });
      expect(await probe()).toBe(
        audience === 'attendee'
          ? available
          : available
            ? 'ready'
            : _state === 'missing function' || _state === 'function not found'
              ? 'missing'
              : 'unavailable'
      );
      expect(database.rpc).toHaveBeenCalledWith(rpc);
      expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
      expect(database.update).not.toHaveBeenCalled();
    }
  );

  it(`refuses ${audience} recovery when the probe reaches its deadline`, async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(controller.signal);
    const abortSignal = vi.fn(
      (signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        })
    );
    database.rpc.mockReturnValue({ abortSignal });
    try {
      const available = probe();
      await vi.waitFor(() => expect(abortSignal).toHaveBeenCalled());
      controller.abort(new DOMException('Deadline reached', 'TimeoutError'));
      await expect(available).resolves.toBe(
        audience === 'attendee' ? false : 'unavailable'
      );
      expect(timeout).toHaveBeenCalledWith(1_500);
    } finally {
      timeout.mockRestore();
    }
  });
}
