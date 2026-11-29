import { beforeEach, expect, it, vi } from 'vitest';

const { rpc, roomAccess } = vi.hoisted(() => ({
  rpc: vi.fn(),
  roomAccess: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc }),
}));
vi.mock('../../../../../features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../../../../features/call/server/room-service', () => ({
  guestPollRoomRoute: roomAccess,
}));

import { GET } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const workspaceId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const url = new Request(
  `https://meet.test/api/meet-call/${meetingId}/workspace-tier`
);
const context = { params: Promise.resolve({ meetingId }) };

beforeEach(() => {
  vi.resetAllMocks();
  roomAccess.mockImplementation(async (_request, _meetingId, read) =>
    Response.json(
      await read({
        meeting: { id: meetingId, ws_id: workspaceId },
        user: { email: 'participant@example.test' },
      })
    )
  );
});

it.each([
  ['FREE', 'FREE', false],
  ['PLUS', 'PLUS', true],
  ['PRO', 'PRO', true],
  ['MAX', 'PRO', true],
  ['ULTRA', 'PRO', true],
  ['ENTERPRISE', 'ENTERPRISE', true],
])(
  'reads %s for the authorized meeting and returns only plan fields',
  async (tier, label, paid) => {
    rpc.mockResolvedValue({ data: tier, error: null });
    expect(await (await GET(url, context)).json()).toEqual({
      tier: label,
      features: {
        liveTranscription: paid,
        mira: paid,
        liveAssessments: true,
      },
    });
    expect(roomAccess).toHaveBeenCalledWith(
      url,
      meetingId,
      expect.any(Function)
    );
    expect(rpc).toHaveBeenCalledWith('_resolve_workspace_tier', {
      p_ws_id: workspaceId,
    });
  }
);

it('does not read the tier when room access is denied', async () => {
  roomAccess.mockResolvedValue(new Response(null, { status: 401 }));
  expect((await GET(url, context)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it('does not report Free when the tier lookup fails', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'lookup failed' } });
  await expect(GET(url, context)).rejects.toMatchObject({ status: 503 });
});
