import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  service: vi.fn(),
  generate: vi.fn(),
  authority: vi.fn(),
  access: {
    user: { id: 'requester' },
    meeting: { ws_id: '00000000-0000-4000-8000-0000000000a1' },
  },
}));
const access = mocks.access;
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock(
  '../../../../../../../../../packages/meet-core/src/features/live-assistant/server/room-mira-authority',
  () => ({ requireRoomMiraAuthority: mocks.authority })
);
vi.mock(
  '@tuturuuu/meet-core/features/call/server/assistant-generation',
  () => ({
    generateMeetAssistant: mocks.generate,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: mocks.service,
  roomRoute: async (
    _req: unknown,
    _id: unknown,
    run: (access: unknown) => Promise<unknown>
  ) => Response.json(await run(mocks.access)),
}));

import { GET, POST } from './route';

const params = { params: Promise.resolve({ meetingId: 'room' }) };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.service.mockResolvedValue({
    text: 'Private',
    continuation: 'secret-provider-signatures',
    approvals: [],
    revision: 1,
    status: 'ready',
  });
  mocks.generate.mockResolvedValue({ ok: true, reviewId: 'message' });
  mocks.authority.mockRejectedValue(
    Object.assign(new Error('Room Mira is unavailable'), { status: 403 })
  );
});
it('returns private display data without the provider continuation', async () => {
  const response = await GET(
    new Request('https://meet.test/review?messageId=message'),
    params
  );
  expect(await response.json()).toEqual({
    text: 'Private',
    approvals: [],
    revision: 1,
    status: 'ready',
  });
});
it('lists only through the requester-scoped room service', async () => {
  await GET(new Request('https://meet.test/review'), params);
  expect(mocks.service).toHaveBeenCalledWith(access, {
    action: 'ai.review.list',
  });
});
it.each(['approve', 'deny', 'share', 'discard'])(
  'denies %s even with a stored review, ignoring forged replacement content',
  async (action) => {
    await expect(
      POST(
        new Request('https://meet.test/review', {
          method: 'POST',
          body: JSON.stringify({
            messageId: 'message',
            revision: 1,
            action,
            body: 'forged',
            continuation: 'forged',
          }),
        }),
        params
      )
    ).rejects.toMatchObject({
      status: 403,
      message: 'Room Mira is unavailable',
    });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.service).not.toHaveBeenCalled();
  }
);
it('rejects invalid review ids before accessing the room', async () => {
  await expect(
    GET(new Request('https://meet.test/review?messageId='), params)
  ).rejects.toMatchObject({ status: 400 });
  expect(mocks.service).not.toHaveBeenCalled();
});
it('denies review writes without room Mira authority but keeps reads open', async () => {
  for (const action of ['approve', 'deny', 'share', 'discard']) {
    await expect(
      POST(
        new Request('https://meet.test/review', {
          method: 'POST',
          body: JSON.stringify({ messageId: 'message', revision: 1, action }),
        }),
        params
      )
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.service).not.toHaveBeenCalled();
  await GET(new Request('https://meet.test/review'), params);
  expect(mocks.service).toHaveBeenCalledWith(access, {
    action: 'ai.review.list',
  });
});

it('resumes approvals through generation and forwards share or discard with authority', async () => {
  mocks.authority.mockResolvedValue({
    payer: 'account',
    billingWorkspaceId: '00000000-0000-4000-8000-0000000000a1',
    apiKey: 'synthetic-key',
  });
  const post = (action: string, signal?: AbortSignal) =>
    POST(
      new Request('https://meet.test/review', {
        method: 'POST',
        body: JSON.stringify({ messageId: 'message', revision: 1, action }),
        signal,
      }),
      params
    );
  const controller = new AbortController();
  await post('approve', controller.signal);
  expect(mocks.generate).toHaveBeenCalledWith(access, {
    signal: expect.any(AbortSignal),
    messageId: 'message',
    timezone: 'UTC',
    resume: { revision: 1, approved: true },
  });
  const passedSignal = mocks.generate.mock.calls[0]?.[1]?.signal as AbortSignal;
  expect(passedSignal.aborted).toBe(false);
  controller.abort();
  expect(passedSignal.aborted).toBe(true);
  await post('share');
  expect(mocks.service).toHaveBeenLastCalledWith(access, {
    action: 'ai.review.share',
    messageId: 'message',
    revision: 1,
  });
});
