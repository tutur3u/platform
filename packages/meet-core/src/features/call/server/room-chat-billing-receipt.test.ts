import { beforeEach, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  eq: vi.fn(),
  in: vi.fn(),
  maybeSingle: vi.fn(),
  select: vi.fn(),
  update: vi.fn(),
}));
const settle = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ from: () => database }),
  }),
}));
vi.mock('@tuturuuu/ai/studio/metering', () => ({ settleAiStudioRun: settle }));

import {
  readRoomChatBilling,
  reconcileRoomChatBilling,
  roomBillingRequestId,
  stageRoomChatBilling,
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
