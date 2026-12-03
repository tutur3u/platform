import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  answer: vi.fn(),
  service: vi.fn(),
  billingSettled: vi.fn(),
  confirmCharge: vi.fn(),
  reconcile: vi.fn(),
  releaseUnstaged: vi.fn(),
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
vi.mock('./private-chat-billing-receipt', async (original) => ({
  ...(await original<typeof import('./private-chat-billing-receipt')>()),
  isPrivateChatLedgerTerminal: mocks.billingSettled,
  confirmPrivateChatCharge: mocks.confirmCharge,
  reconcilePrivateChatFinalization: mocks.reconcile,
  releaseUnstagedPrivateChatHold: mocks.releaseUnstaged,
}));
vi.mock('./room-service', () => ({ callRoomService: mocks.service }));

import { requestPersonalMeetChat } from './personal-chat-request';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.confirmCharge.mockResolvedValue('charged');
});

it('replays a stored answer after a lost response without generating or charging again', async () => {
  mocks.answer.mockResolvedValue({ text: 'Private' });
  mocks.service
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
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
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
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
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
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
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
    .mockRejectedValueOnce(pending)
    .mockRejectedValueOnce(pending)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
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

const recoverable = {
  runId: '4c07ef55-cdf5-4372-90fb-61132b6484e8',
  status: 'succeeded',
  actualCredits: 12,
  usageSource: 'provider',
  answer: 'Requester-only text',
} as const;
const authorized = {
  user: { id: 'user' },
  meeting: { id: 'meeting', ws_id: 'host-workspace' },
} as Parameters<typeof requestPersonalMeetChat>[0];
const retryable = () => ({
  requestId: crypto.randomUUID(),
  startedAt: Date.now(),
  question: 'Hello',
  timezone: 'UTC',
  history: [],
});

it('recovers a paid answer from the requester’s staged receipt without generating again', async () => {
  mocks.service
    .mockResolvedValueOnce({ finalization: recoverable })
    .mockResolvedValueOnce({ ok: true });
  mocks.reconcile.mockResolvedValueOnce('succeeded');
  const input = retryable();
  await expect(requestPersonalMeetChat(authorized, input)).resolves.toEqual({
    text: recoverable.answer,
  });
  expect(mocks.answer).not.toHaveBeenCalled();
  expect(mocks.service).toHaveBeenLastCalledWith(authorized, {
    action: 'personal.finish',
    id: input.requestId,
    text: recoverable.answer,
  });
});

const streamProvider = {
  apiKey: 'mock',
  checkConsent: async () => {},
  stream: {} as NonNullable<
    NonNullable<Parameters<typeof requestPersonalMeetChat>[2]>['stream']
  >,
};

it('keeps the original request ID when persisting the finalization intent fails', async () => {
  const { MeetCallAccessError } = await import('../lib/call-access');
  const pending = new MeetCallAccessError(
    503,
    'Settlement pending',
    'MIRA_PRIVATE_SETTLEMENT_PENDING'
  );
  mocks.service
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
    .mockRejectedValueOnce(new Error('room storage unavailable'))
    .mockRejectedValueOnce(new Error('room storage unavailable'));
  mocks.answer.mockImplementationOnce(
    async (_actor, _turn, _provider, finalize) => {
      const state = await finalize(
        {
          runId: recoverable.runId,
          status: 'succeeded',
          actualCredits: 12,
          metadata: { usage_source: 'provider' },
        },
        recoverable.answer
      ).catch(() => 'pending');
      if (state === 'pending') throw pending;
      return { text: recoverable.answer };
    }
  );
  await expect(
    requestPersonalMeetChat(authorized, retryable(), streamProvider)
  ).rejects.toBe(pending);
  expect(pending).not.toHaveProperty('retryWithNewRequestId');
  expect(mocks.reconcile).not.toHaveBeenCalled();
  expect(mocks.service.mock.calls.map(([, command]) => command.action)).toEqual(
    ['personal.begin', 'personal.stage', 'personal.stage']
  );
  expect(mocks.service.mock.calls[1]?.[1]).toEqual(
    mocks.service.mock.calls[2]?.[1]
  );
});

it('withholds the staged answer while the ledger still cannot confirm settlement', async () => {
  mocks.service.mockResolvedValueOnce({ finalization: recoverable });
  mocks.reconcile.mockResolvedValueOnce('pending');
  const result = await requestPersonalMeetChat(authorized, retryable()).catch(
    (cause: unknown) => cause
  );
  expect(result).toMatchObject({ code: 'MIRA_PRIVATE_SETTLEMENT_PENDING' });
  expect(result).not.toHaveProperty('retryWithNewRequestId');
  expect(mocks.service).toHaveBeenCalledOnce();
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('allows a fresh request only after an unstaged hold and its receipt are terminal', async () => {
  mocks.service
    .mockResolvedValueOnce({ settleUnstaged: true })
    .mockResolvedValueOnce({ settleUnstaged: true })
    .mockResolvedValueOnce({ ok: true });
  mocks.releaseUnstaged
    .mockResolvedValueOnce('pending')
    .mockResolvedValueOnce('terminal');
  const input = retryable();
  await expect(
    requestPersonalMeetChat(authorized, input)
  ).rejects.toMatchObject({ code: 'MIRA_PRIVATE_SETTLEMENT_PENDING' });
  await expect(
    requestPersonalMeetChat(authorized, input)
  ).rejects.toMatchObject({
    code: 'MIRA_PRIVATE_REQUEST_FAILED',
    retryWithNewRequestId: true,
  });
  expect(mocks.service).toHaveBeenLastCalledWith(authorized, {
    action: 'personal.finish',
    afterBillingFence: true,
    id: input.requestId,
  });
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('finishes a fresh legacy reply on a room without finalization', async () => {
  const input = retryable();
  mocks.service
    .mockResolvedValueOnce({ started: true })
    .mockResolvedValueOnce({ ok: true });
  mocks.answer.mockResolvedValueOnce({ text: 'Legacy answer' });
  await expect(
    requestPersonalMeetChat(authorized, input, streamProvider)
  ).resolves.toEqual({ text: 'Legacy answer' });
  expect(mocks.answer.mock.calls[0]?.at(-1)).toBe(true);
  expect(mocks.service.mock.calls.map(([, command]) => command.action)).toEqual(
    ['personal.begin', 'personal.finish']
  );
});

it('does not fence a recently claimed old-room request using a backdated client timestamp', async () => {
  const { MeetCallAccessError } = await import('../lib/call-access');
  mocks.service.mockRejectedValueOnce(
    new MeetCallAccessError(409, 'Pending', 'MIRA_PRIVATE_REQUEST_PENDING')
  );
  mocks.billingSettled.mockResolvedValueOnce(false);
  const turn = { ...retryable(), startedAt: Date.now() - 120_001 };
  await expect(requestPersonalMeetChat(authorized, turn)).rejects.toMatchObject(
    {
      code: 'MIRA_PRIVATE_REQUEST_PENDING',
    }
  );
  expect(mocks.releaseUnstaged).not.toHaveBeenCalled();
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('withholds a cached done reply when the scoped ledger shows zero charge', async () => {
  const turn = retryable();
  mocks.service.mockResolvedValueOnce({
    text: 'Uncharged cached answer',
    attempt: 1,
  });
  mocks.confirmCharge.mockResolvedValueOnce('uncharged');
  await expect(requestPersonalMeetChat(authorized, turn)).rejects.toMatchObject(
    { code: 'MIRA_PRIVATE_BILLING_FAILED' }
  );
  expect(mocks.confirmCharge).toHaveBeenCalledExactlyOnceWith({
    requestId: `meet-private:${authorized.meeting.id}:${authorized.user.id}:${turn.requestId}:retry-1`,
    userId: authorized.user.id,
    workspaceId: authorized.meeting.ws_id,
    replay: true,
  });
  expect(mocks.answer).not.toHaveBeenCalled();
});

it('delivers grounding only in the live response and replays the charge receipt alone', async () => {
  const grounding = {
    sources: [{ url: 'https://example.com/event', title: 'EduFest' }],
    renderedContent: '<div>Search suggestions</div>',
  };
  mocks.answer.mockResolvedValue({ text: 'Public event details', grounding });
  mocks.service
    .mockResolvedValueOnce({ started: true, supportsFinalization: true })
    .mockResolvedValueOnce({ ok: true })
    .mockImplementationOnce(async () => ({
      text: mocks.service.mock.calls[1]?.[1].text,
    }));
  const access = {
    user: { id: 'user' },
    meeting: { id: 'meeting', ws_id: 'host-workspace' },
  } as Parameters<typeof requestPersonalMeetChat>[0];
  const input = {
    requestId: crypto.randomUUID(),
    startedAt: Date.now(),
    question: 'When is EduFest?',
    timezone: 'UTC',
    history: [],
  };
  await expect(requestPersonalMeetChat(access, input)).resolves.toEqual({
    text: 'Public event details',
    grounding,
  });
  expect(JSON.stringify(mocks.service.mock.calls)).not.toContain(
    'Public event details'
  );
  expect(JSON.stringify(mocks.service.mock.calls)).not.toContain('example.com');
  await expect(requestPersonalMeetChat(access, input)).resolves.toEqual({
    text: '',
    notices: ['search_result_expired'],
  });
  expect(mocks.answer).toHaveBeenCalledOnce();
});
