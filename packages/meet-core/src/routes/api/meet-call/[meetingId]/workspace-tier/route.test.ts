import { beforeEach, expect, it, vi } from 'vitest';

const { rpc, from, maybeSingle, roomAccess, creatorStaff, transcriptPayer } =
  vi.hoisted(() => ({
    rpc: vi.fn(),
    from: vi.fn(),
    maybeSingle: vi.fn(),
    roomAccess: vi.fn(),
    creatorStaff: vi.fn(),
    transcriptPayer: vi.fn(),
  }));
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc, from }),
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

vi.mock('@tuturuuu/utils/meet-duration', () => ({
  isVerifiedMeetCreator: creatorStaff,
}));
vi.mock(
  '../../../../../features/meeting-ai/server/transcript-authority',
  () => ({
    requireMeetTranscriptPayer: transcriptPayer,
  })
);

import { resolveMeetingWorkspaceTier } from '../../../../../features/meeting-ai/server/meeting-workspace-tier';
import { GET } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const workspaceId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const url = new Request(
  `https://meet.test/api/meet-call/${meetingId}/workspace-tier`
);
const context = { params: Promise.resolve({ meetingId }) };

beforeEach(() => {
  vi.resetAllMocks();
  from.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle }) }),
  });
  roomAccess.mockImplementation(async (_request, _meetingId, read) =>
    Response.json(
      await read({
        meeting: { id: meetingId, ws_id: workspaceId },
        user: { email: 'participant@example.test' },
        canReadWorkspace: false,
        guest: false,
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

it('includes the hosting workspace name only for signed-in workspace members', async () => {
  rpc.mockResolvedValue({ data: 'PRO', error: null });
  maybeSingle.mockResolvedValue({ data: { name: 'Tuturuuu' }, error: null });
  roomAccess.mockImplementationOnce(async (_request, _meetingId, read) =>
    Response.json(
      await read({
        meeting: { id: meetingId, ws_id: workspaceId },
        user: { email: 'member@example.test' },
        canReadWorkspace: true,
        guest: false,
      })
    )
  );
  expect(await (await GET(url, context)).json()).toEqual({
    tier: 'PRO',
    workspaceName: 'Tuturuuu',
    features: {
      liveTranscription: true,
      mira: true,
      liveAssessments: true,
    },
  });
  expect(from).toHaveBeenCalledWith('workspaces');
});

it('omits the hosting workspace name for guests and non-member participants', async () => {
  rpc.mockResolvedValue({ data: 'PRO', error: null });
  roomAccess.mockImplementationOnce(async (_request, _meetingId, read) =>
    Response.json(
      await read({
        meeting: { id: meetingId, ws_id: workspaceId },
        guest: true,
      })
    )
  );
  const body = await (await GET(url, context)).json();
  expect(body).not.toHaveProperty('workspaceName');
  expect(from).not.toHaveBeenCalled();
});

it.each([true, false])(
  'reports staff room transcription availability from admission (%s)',
  async (allowed) => {
    creatorStaff.mockResolvedValue(true);
    rpc.mockResolvedValue({ data: 'FREE', error: null });
    if (allowed)
      transcriptPayer.mockResolvedValue({ billingWorkspaceId: 'root' });
    else
      transcriptPayer.mockRejectedValue(new Error('Saved payer plan refused'));
    roomAccess.mockImplementationOnce(async (_request, _meetingId, read) =>
      Response.json(
        await read({
          meeting: { id: meetingId, ws_id: workspaceId, creator_id: 'staff' },
          user: { id: 'participant' },
          canReadWorkspace: false,
          guest: false,
        })
      )
    );
    expect(await (await GET(url, context)).json()).toMatchObject({
      tier: 'ENTERPRISE',
      features: { liveTranscription: allowed },
    });
    expect(transcriptPayer).toHaveBeenCalledExactlyOnceWith({
      userId: 'participant',
      meetingId,
      wsId: workspaceId,
    });
  }
);

it('disables staff room transcription for a guest without checking the payer', async () => {
  creatorStaff.mockResolvedValue(true);
  rpc.mockResolvedValue({ data: 'FREE', error: null });
  transcriptPayer.mockResolvedValue({ billingWorkspaceId: 'root' });
  roomAccess.mockImplementationOnce(async (_request, _meetingId, read) =>
    Response.json(
      await read({
        meeting: { id: meetingId, ws_id: workspaceId, creator_id: 'staff' },
        user: { id: 'guest' },
        canReadWorkspace: false,
        guest: true,
      })
    )
  );

  expect(await (await GET(url, context)).json()).toMatchObject({
    tier: 'ENTERPRISE',
    features: { liveTranscription: false },
  });
  expect(transcriptPayer).not.toHaveBeenCalled();
});

it('disables staff room transcription without an availability callback', async () => {
  creatorStaff.mockResolvedValue(true);
  rpc.mockResolvedValue({ data: 'FREE', error: null });

  await expect(
    resolveMeetingWorkspaceTier({ ws_id: workspaceId, creator_id: 'staff' })
  ).resolves.toMatchObject({
    plan: { tier: 'ENTERPRISE', features: { liveTranscription: false } },
  });
});
