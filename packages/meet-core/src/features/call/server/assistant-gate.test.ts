import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cloudflare: vi.fn(),
  callRoom: vi.fn(),
  bill: vi.fn(),
  personalChat: vi.fn(),
  readBody: vi.fn(),
  credits: vi.fn(),
  model: vi.fn(),
  attestation: vi.fn(),
}));
const { AccessError } = vi.hoisted(() => ({
  AccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: AccessError,
}));
vi.mock('../lib/call-access', () => ({ MeetCallAccessError: AccessError }));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  getScenarioPrompt: vi.fn(),
}));
vi.mock('../../meeting-ai/server/provider-transport', () => ({
  meetingProviderTransport: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.credits,
}));
vi.mock('@tuturuuu/ai/meetings/workspace-tools', () => ({
  createMeetWorkspaceTools: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: { getUserById: async () => ({ data: { user: { id: 'actor' } } }) },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: access.meeting.ws_id, creator_id: 'owner' },
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('../../live-assistant/server/mira-attestation', () => ({
  readMiraAdultAttestation: mocks.attestation,
}));
vi.mock('../../live-assistant/server/private-consent', () => ({
  requirePrivateMiraChoice: async () => ({ revision: 1 }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('./chat-billing', () => ({ billMeetChat: mocks.bill }));
vi.mock('./chat-model', () => ({ getMeetChatModel: mocks.model }));
vi.mock('./personal-chat-body', () => ({
  readPersonalChatBody: mocks.readBody,
}));
vi.mock('./personal-chat-request', () => ({
  requestPersonalMeetChat: mocks.personalChat,
}));
vi.mock('./room-service', () => ({
  callRoomService: mocks.callRoom,
  personalWorkspace: vi.fn(async () => 'personal-ws'),
  roomRoute: async (
    _request: Request,
    _id: string,
    work: (access: unknown) => Promise<unknown>
  ) => {
    try {
      return Response.json(await work(access));
    } catch (error) {
      return Response.json(
        {
          error: (error as Error).message,
          code: (error as { code?: string }).code,
        },
        { status: (error as { status?: number }).status ?? 500 }
      );
    }
  },
}));
async function mockedRoomRoute(
  _request: Request,
  _id: string,
  work: (access: unknown) => Promise<unknown>
) {
  try {
    return Response.json(await work(access));
  } catch (error) {
    return Response.json(
      {
        error: (error as Error).message,
        code: (error as { code?: string }).code,
      },
      { status: (error as { status?: number }).status ?? 500 }
    );
  }
}
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: mocks.callRoom,
  markFailureLogged: (error: unknown) => error,
  roomServiceFailureAction: () => undefined,
  wasFailureLogged: () => false,
  roomRoute: mockedRoomRoute,
  meetCallRoomRoute: (
    request: Request,
    id: string,
    _allowGuest: boolean,
    work: (access: unknown) => Promise<unknown>
  ) => mockedRoomRoute(request, id, work),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/personal-chat-body', () => ({
  readPersonalChatBody: mocks.readBody,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/server/personal-chat-request',
  () => ({ requestPersonalMeetChat: mocks.personalChat })
);

const access = {
  user: { id: 'actor' },
  isHost: false,
  canReadWorkspace: true,
  meeting: { id: 'meeting', ws_id: '00000000-0000-4000-8000-0000000000f1' },
};

import { POST as personal } from '../../../routes/api/meet-call/[meetingId]/assistant/personal/route';
import { POST as review } from '../../../routes/api/meet-call/[meetingId]/assistant/review/route';
import { POST as assistant } from '../../../routes/api/meet-call/[meetingId]/assistant/route';
import { generateMeetAssistant } from './assistant-generation';

const bind = () =>
  mocks.cloudflare.mockResolvedValue({
    env: {
      MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
      MEET_AI_DISABLED: 'false',
    },
  });
const ctx = { params: Promise.resolve({ meetingId: 'meeting' }) };
const send = (handler: typeof assistant, body: unknown) =>
  handler(
    new Request('https://meet.tuturuuu.com/api/meet-call/x/assistant', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    ctx
  );
const noAiWork = () => {
  expect(mocks.callRoom).not.toHaveBeenCalled();
  expect(mocks.bill).not.toHaveBeenCalled();
  expect(mocks.personalChat).not.toHaveBeenCalled();
  expect(mocks.credits).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
};

describe('assistant mutations workspace gate', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    bind();
    mocks.readBody.mockResolvedValue({
      requestId: '00000000-0000-4000-8000-0000000000e1',
      startedAt: 1,
      question: 'hi',
      history: [],
      timezone: 'UTC',
    });
  });

  it.each(['missing', 'unreadable'])(
    'denies Room Mira, Private Mira chat and review writes when acceptance is %s before any credit or model call',
    async (state) => {
      if (state === 'unreadable')
        mocks.attestation.mockRejectedValue(new Error('lookup failed'));
      else mocks.attestation.mockResolvedValue(null);
      const code =
        state === 'missing' ? 'owner_must_enable' : 'temporary_error_retry';
      await expect(
        generateMeetAssistant(access as never, {
          messageId: 'm',
          timezone: 'UTC',
        })
      ).rejects.toMatchObject({
        status: 403,
        code,
      });
      const replies = [
        await send(assistant, { messageId: 'm', timezone: 'UTC' }),
        await send(personal, {
          requestId: '00000000-0000-4000-8000-0000000000e1',
          startedAt: 1,
          question: 'hi',
          history: [],
          timezone: 'UTC',
        }),
        ...(await Promise.all(
          ['approve', 'deny', 'share', 'discard'].map((action) =>
            send(review, { messageId: 'm', revision: 0, action })
          )
        )),
      ];
      for (const [index, reply] of replies.entries()) {
        expect(reply.status).toBe(
          state === 'unreadable' && index === 1 ? 503 : 403
        );
        expect(await reply.json()).toMatchObject({
          code,
        });
      }
      noAiWork();
    }
  );
});
