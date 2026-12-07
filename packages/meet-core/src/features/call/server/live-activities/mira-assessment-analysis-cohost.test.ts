import {
  admitOrHold,
  createMeetRoomSnapshot,
  MIRA_ROOM_NOTICE_VERSION as version,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type RoomServiceState,
  roomService,
} from '../../../../../../../apps/meet-realtime/src/room-service';
import { EMPTY_ACTIVITIES } from '../../../../../../realtime/src/meet/live-activity-views';

/**
 * A co-host's assessment analysis runs on the real credit path: the payer is
 * resolved from the meeting, the credit check and the charge name the host's
 * workspace, and the co-host is only the attributed user.
 */
const f = vi.hoisted(() => ({
  call: vi.fn(),
  payer: vi.fn(),
  credits: vi.fn(),
  executed: vi.fn(),
  billed: vi.fn(),
  upstream: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../room-service', () => ({ callRoomService: f.call }));
vi.mock('../../lib/call-access', () => ({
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
vi.mock('./mira-activity-gate', () => ({
  requireSignedInAccess: (access: unknown) => access,
  runActivityMira: (
    access: { user: { id: string } },
    run: (gate: unknown) => Promise<unknown>
  ) =>
    run({
      access,
      userId: access.user.id,
      checkConsent: async () => undefined,
    }),
}));
vi.mock('../../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [model],
}));
vi.mock('../chat-model', () => ({ getMeetChatModel: async () => model }));
vi.mock('../../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: f.payer,
}));
vi.mock('../../../live-assistant/server/meet-ai-provider-failure', () => ({
  meetProviderFailure: (cause: unknown) => cause,
  providerDispatchUncertain: () => false,
}));
vi.mock('../../../live-assistant/server/meet-ai-routing', () => ({
  trackMeetProviderRequest: (fetch: typeof globalThis.fetch) => ({
    fetch,
    signal: new AbortController().signal,
    beforeOutput: () => true,
    dispatchUncertain: () => false,
  }),
  executeMeetAiCandidates: async (
    models: unknown[],
    input: unknown,
    attempt: (input: unknown) => Promise<unknown>
  ) => {
    f.executed(input);
    return {
      result: await attempt({
        model: models[0],
        credential: {
          source: 'platform',
          providerOptions: { apiKey: 'key', fetch: f.upstream },
        },
        requestId: 'request',
      }),
    };
  },
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.credits,
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: async (
    _db: unknown,
    _model: unknown,
    max: number
  ) => max,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('../chat-billing', () => ({
  withObservedUsage: (error: object) => error,
  billMeetChat: async (
    input: {
      workspaceId: string;
      userId: string;
      acceptAnswer?: (text: string) => Promise<void>;
    },
    generate: (allowSearch: boolean) => Promise<{ text: string }>
  ) => {
    const answer = await generate(false);
    await input.acceptAnswer?.(answer.text);
    f.billed({ workspaceId: input.workspaceId, userId: input.userId });
    return answer;
  },
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({
  answerMeetChat: async (
    _history: unknown,
    _cap: unknown,
    _prompt: unknown,
    _model: unknown,
    _context: unknown,
    options: { provider: { fetch: typeof fetch } }
  ) => {
    await options.provider.fetch('https://provider.test/x', {
      method: 'POST',
    });
    return { text: report };
  },
}));

import { analyzeMeetAssessment } from './mira-assessment-analysis';

const host = '00000000-0000-4000-8000-0000000000a1';
const learner = '00000000-0000-4000-8000-0000000000b2';
const coHost = '00000000-0000-4000-8000-0000000000c3';
const q1 = '00000000-0000-4000-8000-0000000000d4';
const meetingId = '00000000-0000-4000-8000-000000000002';
const hostWorkspace = '00000000-0000-4000-8000-000000000003';
const model = {
  id: 'google/gemini-3.1-flash-lite',
  providerModelId: 'gemini-3.1-flash-lite',
  inputPricePerToken: 0.25 / 1e6,
  outputPricePerToken: 1.5 / 1e6,
  cacheReadPricePerToken: null,
  tieredPricing: false,
};
const report = JSON.stringify({
  summary: 'Most people understood.',
  items: [],
  misconceptions: [],
  followUps: [],
});
const token = (id: string) =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId,
    mode: 'call',
    role: id === host ? 'host' : 'speaker',
    roomId: 'room',
    scopes: ['meet:server'],
    userId: id,
    accountId: id,
    wsId: hostWorkspace,
  });
const coHostAccess = {
  user: { id: coHost },
  isHost: false,
  meeting: { id: meetingId, ws_id: hostWorkspace, creator_id: host },
} as never;

let room: RoomServiceState;
function apply(id: string, command: unknown) {
  const result = roomService(room, token(id), command);
  room = result.state;
  if ((result.status ?? 200) >= 400)
    throw Object.assign(new Error('room refused'), {
      status: result.status,
    });
  return result.body;
}
const allowance = (remaining: number) =>
  remaining > 0
    ? { allowed: true, remainingCredits: remaining, maxOutputTokens: 4096 }
    : { allowed: false, remainingCredits: 0, errorCode: null };

beforeEach(() => {
  vi.resetAllMocks();
  f.payer.mockImplementation(async (meeting: { ws_id: string }) => ({
    workspaceId: meeting.ws_id,
    sourceKind: 'platform',
    revalidate: async () => undefined,
  }));
  f.upstream.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          candidates: [{}],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
        }),
        { status: 200 }
      )
  );
  f.call.mockImplementation(
    async (access: { user: { id: string } }, command: unknown) =>
      apply(access.user.id, command)
  );
  room = { ...createMeetRoomSnapshot(), roomAdmins: [coHost] };
  const joinedAt = new Date().toISOString();
  for (const id of [host, learner, coHost])
    room = admitOrHold(room, token(id), joinedAt).state;
  apply(host, {
    action: 'mira.room.accept',
    revision: 1,
    capabilities: ['chat'],
    noticeVersion: version,
    audienceAdultConfirmed: true,
  });
  const staged = apply(learner, {
    action: 'mira.room.choice',
    choice: 'on',
    version,
    acceptanceRevision: 1,
  }) as { pendingId?: string };
  apply(learner, { action: 'mira.room.confirm', pendingId: staged.pendingId });
  room = {
    ...room,
    liveActivities: {
      ...EMPTY_ACTIVITIES,
      assessment: {
        status: 'closed',
        released: false,
        items: [{ id: q1, prompt: 'Explain why', kind: 'long' }],
        responses: [
          {
            participantId: learner,
            itemId: q1,
            answer: 'A written answer',
            revision: 0,
            mira: {
              accountId: learner,
              revision: room.miraRoom?.choices[learner]?.revision ?? -1,
            },
          },
        ],
      },
    },
  };
});

describe("a co-host's assessment analysis", () => {
  it("is charged to the host's workspace and attributed to the co-host", async () => {
    f.credits.mockImplementation(async (workspaceId: string) =>
      allowance(workspaceId === hostWorkspace ? 100 : 0)
    );
    const result = await analyzeMeetAssessment(coHostAccess, { locale: 'en' });
    expect(result).toMatchObject({ kind: 'ready' });
    expect(f.payer).toHaveBeenCalledWith(
      expect.objectContaining({ id: meetingId, ws_id: hostWorkspace })
    );
    expect(f.credits).toHaveBeenCalledTimes(1);
    expect(f.credits).toHaveBeenCalledWith(
      hostWorkspace,
      model.id,
      'chat',
      expect.objectContaining({ userId: coHost })
    );
    expect(f.executed).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: hostWorkspace,
        userId: coHost,
        meetingId,
      })
    );
    expect(f.billed.mock.calls).toEqual([
      [{ workspaceId: hostWorkspace, userId: coHost }],
    ]);
    // Every room call ran with the co-host's own authority.
    for (const [, , options] of f.call.mock.calls)
      expect(options).toEqual({ coHost: true });
  });

  it("is refused before the provider when the host's credits are exhausted", async () => {
    f.credits.mockImplementation(async (workspaceId: string) =>
      allowance(workspaceId === hostWorkspace ? 0 : 1_000_000)
    );
    await expect(
      analyzeMeetAssessment(coHostAccess, { locale: 'en' })
    ).rejects.toMatchObject({ status: 402, code: 'MIRA_CREDITS_UNAVAILABLE' });
    expect(f.upstream).not.toHaveBeenCalled();
    expect(f.billed).not.toHaveBeenCalled();
    expect(room.assessmentAnalysisRelease?.report).toBeUndefined();
    // The refused run still ends its slot.
    expect(room.assessmentAnalysis?.finishedAt).toBeDefined();
  });

  it('is refused by the room once the host revokes the co-host', async () => {
    f.credits.mockImplementation(async () => allowance(100));
    room = { ...room, roomAdmins: [] };
    await expect(
      analyzeMeetAssessment(coHostAccess, { locale: 'en' })
    ).rejects.toMatchObject({ status: 403 });
    expect(f.credits).not.toHaveBeenCalled();
    expect(f.billed).not.toHaveBeenCalled();
  });

  it('is refused by the room for an outside-workspace co-host before checking credits', async () => {
    f.credits.mockImplementation(async () => allowance(100));
    const outsideId = '00000000-0000-4000-8000-0000000000e5';
    const outsideToken = {
      ...token(outsideId),
      participantKind: 'guest' as const,
      admission: 'lobby' as const,
    };
    room = { ...room, roomAdmins: [coHost, outsideId] };
    room = admitOrHold(room, outsideToken, new Date().toISOString()).state;
    f.call.mockImplementation(
      async (access: { user: { id: string } }, command: unknown) => {
        const current =
          access.user.id === outsideId ? outsideToken : token(access.user.id);
        const result = roomService(room, current, command);
        room = result.state;
        if ((result.status ?? 200) >= 400)
          throw Object.assign(new Error('room refused'), {
            status: result.status,
          });
        return result.body;
      }
    );
    await expect(
      analyzeMeetAssessment(
        {
          ...coHostAccess,
          user: { id: outsideId },
        } as never,
        { locale: 'en' }
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(f.credits).not.toHaveBeenCalled();
    expect(f.billed).not.toHaveBeenCalled();
  });
});
