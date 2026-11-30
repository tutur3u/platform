import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  answer: vi.fn(),
  service: vi.fn(),
  billingSettled: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/call-access', () => ({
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
vi.mock('./personal-assistant', () => ({
  answerPersonalMeetChat: mocks.answer,
}));
vi.mock('./private-chat-billing-receipt', () => ({
  isPrivateChatBillingFailureSettled: mocks.billingSettled,
}));
vi.mock('./room-service', () => ({ callRoomService: mocks.service }));

import { requestPersonalMeetChat } from './personal-chat-request';

beforeEach(() => {
  vi.resetAllMocks();
});

it('replays a stored answer after a lost response without generating or charging again', async () => {
  mocks.answer.mockResolvedValue({ text: 'Private' });
  mocks.service
    .mockResolvedValueOnce({ started: true })
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ text: 'Private' });
  const access = {
    user: { id: 'user' },
    meeting: { id: 'meeting', ws_id: 'host-workspace' },
  } as Parameters<typeof requestPersonalMeetChat>[0];
  const input = {
    requestId: crypto.randomUUID(),
    startedAt: Date.now(),
    question: 'Hello',
    timezone: 'UTC',
    history: [],
  };
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(requestPersonalMeetChat(access, input)).resolves.toEqual({
    text: 'Private',
  });
  expect(warning).not.toHaveBeenCalled();
  expect(mocks.service.mock.calls[1]![1]).toEqual(
    mocks.service.mock.calls[2]![1]
  );
  warning.mockRestore();
  expect(await requestPersonalMeetChat(access, input)).toEqual({
    text: 'Private',
  });
  expect(mocks.answer).toHaveBeenCalledOnce();
  expect(mocks.service.mock.calls[0]![1]).toEqual(
    mocks.service.mock.calls[3]![1]
  );
});

it('returns the paid answer after bounded identical receipt retries are exhausted', async () => {
  mocks.answer.mockResolvedValue({ text: 'Private' });
  mocks.service
    .mockResolvedValueOnce({ started: true })
    .mockRejectedValue(new Error('storage offline'));
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const access = {
    user: { id: 'user' },
    meeting: { id: 'meeting', ws_id: 'host-workspace' },
  } as Parameters<typeof requestPersonalMeetChat>[0];
  try {
    await expect(
      requestPersonalMeetChat(access, {
        requestId: crypto.randomUUID(),
        startedAt: Date.now(),
        question: 'Hello',
        timezone: 'UTC',
        history: [],
      })
    ).resolves.toEqual({ text: 'Private' });
    expect(mocks.answer).toHaveBeenCalledOnce();
    expect(mocks.service).toHaveBeenCalledTimes(4);
    const writes = mocks.service.mock.calls.slice(1).map((call) => call[1]);
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[1]).toEqual(writes[2]);
    expect(warning).toHaveBeenCalledWith(
      'Meet private answer recovery storage unavailable'
    );
  } finally {
    warning.mockRestore();
  }
});

it('records a terminal receipt for a typed generation failure without returning an answer', async () => {
  const { MeetCallAccessError } = await import('../lib/call-access');
  const refusal = new MeetCallAccessError(
    502,
    'Provider unavailable',
    'MIRA_PRIVATE_PROVIDER_FAILED'
  );
  mocks.answer.mockRejectedValue(refusal);
  mocks.service
    .mockResolvedValueOnce({ started: true })
    .mockResolvedValueOnce({ ok: true });
  const access = {
    user: { id: 'user' },
    meeting: { id: 'meeting', ws_id: 'host-workspace' },
  } as Parameters<typeof requestPersonalMeetChat>[0];
  const input = {
    requestId: crypto.randomUUID(),
    startedAt: Date.now(),
    question: 'Hello',
    timezone: 'UTC',
    history: [],
  };
  await expect(requestPersonalMeetChat(access, input)).rejects.toBe(refusal);
  expect(refusal).toHaveProperty('retryWithNewRequestId', true);
  expect(mocks.service).toHaveBeenLastCalledWith(access, {
    action: 'personal.finish',
    id: input.requestId,
  });
  expect(mocks.answer).toHaveBeenCalledOnce();
});

it('keeps the same receipt during uncertain settlement and permits a new ID after reconciliation', async () => {
  const { MeetCallAccessError } = await import('../lib/call-access');
  const settling = new MeetCallAccessError(
    503,
    'Credit settlement pending',
    'MIRA_PRIVATE_SETTLEMENT_PENDING'
  );
  const pending = new MeetCallAccessError(
    409,
    'Request already attempted',
    'MIRA_PRIVATE_REQUEST_PENDING'
  );
  const access = {
    user: { id: 'user' },
    meeting: { id: 'meeting', ws_id: 'host-workspace' },
  } as Parameters<typeof requestPersonalMeetChat>[0];
  const input = {
    requestId: crypto.randomUUID(),
    startedAt: Date.now(),
    question: 'Hello',
    timezone: 'UTC',
    history: [],
  };
  mocks.answer
    .mockRejectedValueOnce(settling)
    .mockResolvedValueOnce({ text: 'Recovered' });
  mocks.service
    .mockResolvedValueOnce({ started: true })
    .mockRejectedValueOnce(pending)
    .mockRejectedValueOnce(pending)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ started: true })
    .mockResolvedValueOnce({ ok: true });
  mocks.billingSettled.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  await expect(requestPersonalMeetChat(access, input)).rejects.toBe(settling);
  expect(settling).not.toHaveProperty('retryWithNewRequestId');
  await expect(requestPersonalMeetChat(access, input)).rejects.toBe(pending);
  expect(mocks.answer).toHaveBeenCalledOnce();
  expect(mocks.service.mock.calls).toHaveLength(2);

  await expect(requestPersonalMeetChat(access, input)).rejects.toMatchObject({
    code: 'MIRA_PRIVATE_REQUEST_FAILED',
    retryWithNewRequestId: true,
  });
  expect(mocks.billingSettled).toHaveBeenLastCalledWith({
    userId: 'user',
    meetingId: 'meeting',
    workspaceId: 'host-workspace',
    requestId: input.requestId,
  });
  expect(mocks.service).toHaveBeenLastCalledWith(access, {
    action: 'personal.finish',
    id: input.requestId,
  });
  expect(mocks.answer).toHaveBeenCalledOnce();
  await expect(
    requestPersonalMeetChat(access, {
      ...input,
      requestId: crypto.randomUUID(),
    })
  ).resolves.toEqual({ text: 'Recovered' });
  expect(mocks.answer).toHaveBeenCalledTimes(2);
});
