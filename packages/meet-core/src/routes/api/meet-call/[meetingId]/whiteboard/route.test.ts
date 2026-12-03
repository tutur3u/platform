import { beforeEach, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  ended: vi.fn(async () => ({ links: [] })),
  live: vi.fn(async () => ({ links: [], canManage: false, available: [] })),
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {},
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  guestPollRoomRoute: async (
    _request: Request,
    _meetingId: string,
    run: (access: unknown) => Promise<unknown>
  ) => Response.json(await run({ guest: false })),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/whiteboard', () => ({
  joinMeetingWhiteboard: vi.fn(),
  listEndedMeetingWhiteboards: fx.ended,
  listMeetingWhiteboards: fx.live,
  runMeetingWhiteboardAction: vi.fn(),
  whiteboardActionSchema: { safeParse: vi.fn() },
}));

const { GET } = await import('./route');
const params = Promise.resolve({ meetingId: 'meeting' });

beforeEach(() => vi.clearAllMocks());

it('serves the recap list for the recap view', async () => {
  await GET(new Request('https://meet.test/x?view=recap'), { params });
  expect(fx.ended).toHaveBeenCalledTimes(1);
  expect(fx.live).not.toHaveBeenCalled();
});

it('serves the live list otherwise', async () => {
  await GET(new Request('https://meet.test/x'), { params });
  expect(fx.live).toHaveBeenCalledTimes(1);
  expect(fx.ended).not.toHaveBeenCalled();
});
