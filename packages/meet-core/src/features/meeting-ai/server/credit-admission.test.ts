vi.mock('../../live-assistant/server/meet-ai-credential-context', () => ({
  meetAiCredentialContext: async () => ({
    broker: {
      fetch: async () => new Response(null, { status: 500 }),
      resolveAiProvider: async () => ({
        status: 'ok' as const,
        resolution: {
          workspace: null,
          platform: { state: 'unmanaged' as const },
        },
      }),
    },
    environmentKey: () => 'fixture',
  }),
}));

vi.mock('../../call/server/chat-model', () => ({
  getMeetChatModel: async () => ({ id: 'google/host-plan-model' }),
}));
import { meetAiBillingWorkspaceId } from '../../live-assistant/server/mira-billing';
import { beforeEach, expect, it, vi } from 'vitest';

const check = vi.hoisted(() => vi.fn());
const meetingWorkspace = 'd290f1ee-6c54-4b01-90e6-d701748f0851';
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: check,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { ws_id: meetingWorkspace },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('./access', () => ({
  MeetAiError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { admitMeetCredits } from './credit-admission';

const allowed = { allowed: true, tier: 'FREE', maxOutputTokens: 2048 };
const failedCheck = { allowed: false, errorCode: 'CREDIT_CHECK_FAILED' };
beforeEach(() => vi.resetAllMocks());

it('retries a transient credit check and admits once it recovers', async () => {
  check.mockResolvedValueOnce(failedCheck).mockResolvedValueOnce(allowed);
  await expect(admitMeetCredits('actor', 'meeting')).resolves.toEqual({
    workspaceId: meetingWorkspace,
    allowance: allowed,
    credential: expect.objectContaining({ source: 'environment' }),
  });
  expect(check).toHaveBeenCalledTimes(2);
  expect(check).toHaveBeenCalledWith(
    meetingWorkspace,
    'google/gemini-3.5-flash-lite',
    'generate',
    { userId: 'actor' }
  );
});

it('retries a thrown credit check', async () => {
  check
    .mockRejectedValueOnce(new Error('fetch failed'))
    .mockResolvedValueOnce(allowed);
  await expect(admitMeetCredits('actor', 'meeting')).resolves.toMatchObject({
    allowance: allowed,
  });
  expect(check).toHaveBeenCalledTimes(2);
});

it('bounds transient retries and returns a retryable 503', async () => {
  check.mockResolvedValue(failedCheck);
  await expect(admitMeetCredits('actor', 'meeting')).rejects.toMatchObject({
    status: 503,
    code: 'MEET_AI_CREDIT_CHECK_FAILED',
  });
  expect(check).toHaveBeenCalledTimes(3);
});

it.each([
  ['CREDITS_EXHAUSTED', 'MEET_AI_CREDITS_EXHAUSTED'],
  ['DAILY_LIMIT_REACHED', 'MEET_AI_CREDITS_DAILY_LIMIT'],
  ['MODEL_NOT_ALLOWED', 'MEET_AI_MODEL_NOT_ON_PLAN'],
  ['NO_ALLOCATION', 'MEET_AI_CREDITS_UNAVAILABLE'],
  [null, 'MEET_AI_CREDITS_UNAVAILABLE'],
])('refuses %s once without retrying', async (errorCode, code) => {
  check.mockResolvedValue({ allowed: false, errorCode });
  await expect(admitMeetCredits('actor', 'meeting')).rejects.toMatchObject({
    status: 402,
    code,
  });
  expect(check).toHaveBeenCalledTimes(1);
});

it.each(['host', 'member', 'guest'])(
  'bills the meeting workspace and attributes the %s actor',
  async (userId) => {
    check.mockResolvedValue(allowed);
    await expect(admitMeetCredits(userId, 'meeting')).resolves.toMatchObject({
      workspaceId: meetingWorkspace,
    });
    expect(check).toHaveBeenCalledWith(
      meetingWorkspace,
      expect.any(String),
      'generate',
      { userId }
    );
  }
);

it('uses the verified meeting workspace when the route already resolved it', async () => {
  check.mockResolvedValue(allowed);
  await expect(
    admitMeetCredits(
      'actor',
      'meeting',
      meetAiBillingWorkspaceId({ ws_id: meetingWorkspace })
    )
  ).resolves.toEqual({
    workspaceId: meetingWorkspace,
    allowance: allowed,
    credential: expect.objectContaining({ source: 'environment' }),
  });
  expect(check).toHaveBeenCalledWith(
    meetingWorkspace,
    'google/gemini-3.5-flash-lite',
    'generate',
    { userId: 'actor' }
  );
});

it('admits notes on the host workspace plan model', async () => {
  check.mockResolvedValue(allowed);
  await expect(
    admitMeetCredits('host', 'meeting', undefined, 'notes')
  ).resolves.toMatchObject({
    workspaceId: meetingWorkspace,
    notesModel: { id: 'google/host-plan-model' },
  });
  expect(check).toHaveBeenCalledExactlyOnceWith(
    meetingWorkspace,
    'google/host-plan-model',
    'generate',
    { userId: 'host' }
  );
});
