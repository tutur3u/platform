import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  authority: vi.fn(),
  fence: vi.fn(),
  payer: vi.fn(),
  room: vi.fn(),
  answer: vi.fn(),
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
vi.mock('../../live-assistant/server/room-mira-authority', () => ({
  requireMiraAttendeeAuthority: vi.fn(),
  requireRoomMiraAuthority: f.authority,
  requireRoomMiraFence: f.fence,
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  readRoomAiSettings: vi.fn(),
  resolveRoomAiPayer: f.payer,
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [{ id: 'model' }],
  readMeetAiPlanModels: async () => ({}),
}));
vi.mock('../../live-assistant/server/meet-ai-provider-failure', () => ({
  meetProviderFailure: (error: unknown) => error,
}));
vi.mock('../../live-assistant/server/meet-ai-routing', () => ({
  executeMeetAiCandidates: async (
    candidates: unknown[],
    _options: unknown,
    attempt: (run: unknown) => Promise<unknown>
  ) => ({
    result: await attempt({
      model: candidates[0],
      credential: { providerOptions: {} },
      requestId: 'request',
    }),
  }),
}));
vi.mock('./meet-chat-attempt', () => ({
  admitMeetChatCredits: vi.fn(),
  runMeetChatAttempt: (
    _options: unknown,
    run: (cap: number, allowSearch: boolean, billing: unknown) => unknown
  ) => run(1000, false, undefined),
}));
vi.mock('../../live-assistant/server/room-mira-provider-fetch', () => ({
  roomMiraProviderFetch: () => ({
    fetch: undefined,
    signal: undefined,
    observed: () => undefined,
    withdrawn: () => undefined,
    dispatchUncertain: () => false,
  }),
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  getScenarioPrompt: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../live-assistant/server/refusals', () => ({
  roomSearchCreditStep: vi.fn(),
}));
vi.mock('../../live-assistant/server/mira-billing', () => ({
  meetAiBillingWorkspaceId: () => WS,
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: f.answer }));
vi.mock('@tuturuuu/ai/meetings/chat-language', () => ({
  meetReplyLanguage: () => 'English',
}));
vi.mock('@tuturuuu/ai/meetings/workspace-tools', () => ({
  createMeetWorkspaceTools: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('./chat-billing', () => ({
  withObservedUsage: (error: unknown) => error,
}));
vi.mock('./chat-model', () => ({ getMeetChatModel: vi.fn() }));
vi.mock('./room-search-privacy', () => ({ roomSearchPrivacy: vi.fn() }));
vi.mock('./room-search-projects', () => ({
  readMeetingSearchProjects: vi.fn(),
  readSearchWorkspaceNames: vi.fn(),
}));
vi.mock('./room-service', () => ({
  callRoomService: f.room,
  personalWorkspace: vi.fn(),
}));
vi.mock('./room-chat-billing-receipt', () => ({
  readRoomChatBilling: vi.fn(),
  reconcileRoomChatBilling: vi.fn(),
  roomBillingRequestId: vi.fn(),
  roomChatRecoveryAvailable: vi.fn(),
  finalizeRoomChatBilling: vi.fn(),
}));

import { MeetCallAccessError } from '../lib/call-access';
import { generateMeetAssistant } from './assistant-generation';

const WS = '00000000-0000-4000-8000-0000000000b1';
const access = {
  user: { id: 'asker' },
  guest: false,
  isHost: false,
  meeting: { id: 'meeting', ws_id: WS, name: 'Biology', creator_id: 'host' },
} as unknown as Parameters<typeof generateMeetAssistant>[0];

/** The context the room returns from `ai.reserve` for a strict room. */
const reserved = {
  chat: [{ body: 'What is 2 + 2?', displayName: 'Asker' }],
  prompt: 'What is 2 + 2?',
  meetingContext: {
    observedAt: '2026-12-04T00:00:00.000Z',
    participantCount: 2,
    deviceCount: 2,
    participants: [],
  },
  proactive: { confidence: 'strict', length: 'brief', language: 'auto' },
};

const ask = (extra: Record<string, unknown> = {}) =>
  generateMeetAssistant(access, {
    messageId: 'question',
    timezone: 'UTC',
    proactive: true,
    ...extra,
  } as Parameters<typeof generateMeetAssistant>[1]);

const actions = () =>
  f.room.mock.calls.map(([, body]) => (body as { action: string }).action);

beforeEach(() => {
  vi.clearAllMocks();
  f.authority.mockResolvedValue({ apiKey: 'key', billingWorkspaceId: WS });
  f.fence.mockResolvedValue(undefined);
  f.payer.mockResolvedValue({
    workspaceId: WS,
    models: {},
    revalidate: undefined,
    sourceKind: undefined,
  });
  f.room.mockImplementation(async (_access, body: { action: string }) =>
    body.action === 'ai.reserve' ? reserved : { ok: true }
  );
  f.answer.mockResolvedValue({
    text: 'CONFIDENCE: 80\nIt is four.',
    costUsd: 0.01,
    finishReason: 'stop',
  });
});

it('gates on the room’s confidence, never on one the client sends', async () => {
  // 80 clears relaxed (50) but not the room's strict minimum (90).
  await expect(ask({ confidence: 'relaxed' })).resolves.toMatchObject({
    skipped: true,
  });
  expect(f.room).toHaveBeenLastCalledWith(access, {
    action: 'ai.finish',
    messageId: 'question',
    costUsd: 0.01,
  });
  // The wording follows the room's brief length, whatever the request says.
  const options = f.answer.mock.calls[0]?.[5] as {
    scenarioInstructions: string;
    singlePass?: boolean;
  };
  expect(options.scenarioInstructions).toContain('one or two short sentences');
  expect(options.singlePass).toBe(true);
});

it('posts an answer that clears the room’s minimum without the confidence line', async () => {
  f.answer.mockResolvedValue({
    text: 'CONFIDENCE: 95\nIt is four.',
    costUsd: 0.01,
    finishReason: 'stop',
  });
  await expect(ask()).resolves.toMatchObject({ ok: true });
  expect(f.room).toHaveBeenLastCalledWith(access, {
    action: 'ai.finish',
    messageId: 'question',
    body: 'It is four.',
    costUsd: 0.01,
  });
});

it('stops before reserving or generating when the consent fence refuses', async () => {
  f.fence.mockRejectedValue(
    new MeetCallAccessError(403, 'Mira paused', 'MIRA_FENCE')
  );
  await expect(ask()).rejects.toMatchObject({ status: 403 });
  expect(f.room).not.toHaveBeenCalled();
  expect(f.answer).not.toHaveBeenCalled();
});

it('waits for the consent fence before the room reserves the turn', async () => {
  let release!: () => void;
  f.fence.mockReturnValue(
    new Promise<void>((resolve) => {
      release = resolve;
    })
  );
  const pending = ask();
  for (let tick = 0; tick < 10; tick++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  // The payer read may overlap the fence; nothing reaches the room or model.
  expect(f.payer).toHaveBeenCalled();
  expect(f.room).not.toHaveBeenCalled();
  expect(f.answer).not.toHaveBeenCalled();
  release();
  await expect(pending).resolves.toMatchObject({ ok: true });
  expect(actions()).toEqual(['ai.reserve', 'ai.finish']);
});
