import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  authority: vi.fn(),
  attendeeAuthority: vi.fn(),
  fence: vi.fn(),
  payer: vi.fn(),
  readSettings: vi.fn(),
  room: vi.fn(),
  answer: vi.fn(),
  getScenarioSession: vi.fn(),
  workspaceAllowsSearch: vi.fn(),
  createWorkspaceTools: vi.fn(),
  verifyMembership: vi.fn(),
  getPermissions: vi.fn(),
  personalWorkspace: vi.fn(),
  runAttempt: vi.fn(),
  admitCredits: vi.fn(),
  readReceipt: vi.fn(),
  recoveryAvailable: vi.fn(),
  getChatModel: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../../scenario/session', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../scenario/session')>();
  return {
    ...actual,
    getScenarioSession: f.getScenarioSession,
  };
});
vi.mock('../../live-assistant/server/room-mira-authority', () => ({
  requireMiraAttendeeAuthority: f.attendeeAuthority,
  requireRoomMiraAuthority: f.authority,
  requireRoomMiraFence: f.fence,
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  readRoomAiSettings: f.readSettings,
  resolveRoomAiPayer: f.payer,
}));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [
    { id: 'google/gemini-2.5-flash', providerModelId: 'gemini-2.5-flash' },
  ],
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
      credential: { billing: 'credits', providerOptions: {} },
      requestId: 'request',
      candidate: { index: 0, hasNext: false },
    }),
  }),
  trackMeetProviderRequest: () => ({
    fetch: vi.fn(),
    signal: undefined,
    beforeOutput: () => false,
    dispatchUncertain: () => false,
    confirmedNoCharge: () => false,
  }),
}));
vi.mock('./meet-chat-attempt', () => ({
  admitMeetChatCredits: f.admitCredits,
  runMeetChatAttempt: f.runAttempt,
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
  createMeetWorkspaceTools: f.createWorkspaceTools,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: f.workspaceAllowsSearch,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { name: 'Test Workspace' },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: f.getPermissions,
  verifyWorkspaceMembershipType: f.verifyMembership,
}));
vi.mock('./chat-billing', () => ({
  withObservedUsage: (error: unknown) => error,
}));
vi.mock('./chat-model', () => ({ getMeetChatModel: f.getChatModel }));
vi.mock('./mira-search-flag', () => ({ isMeetMiraSearchEnabled: () => true }));
vi.mock('./room-search-privacy', () => ({
  roomSearchPrivacy: () => ({
    identifiers: [],
    workspaces: ['Test Workspace'],
    phrases: [],
  }),
}));
vi.mock('./room-search-projects', () => ({
  readMeetingSearchProjects: async () => [],
  readSearchWorkspaceNames: async () => ['Test Workspace'],
}));
vi.mock('./room-service', () => ({
  callRoomService: f.room,
  personalWorkspace: f.personalWorkspace,
}));
vi.mock('./room-chat-billing-receipt', () => ({
  readRoomChatBilling: f.readReceipt,
  reconcileRoomChatBilling: vi.fn(),
  roomBillingRequestId: () => 'room-billing-req',
  roomChatRecoveryAvailable: f.recoveryAvailable,
  finalizeRoomChatBilling: vi.fn(),
}));

import { generateMeetAssistant } from './assistant-generation';
import { answerPersonalMeetChat } from './personal-assistant';
import {
  MIRA_ATTENDEE_POLL_GUARDRAIL,
  resolveRoomScenarioPrompt,
} from './scenario-assistant';

const WS = '00000000-0000-4000-8000-0000000000b1';
const MEETING_ID = '00000000-0000-4000-8000-0000000000m1';
const PRIVATE_SENTINEL = 'SENTINEL_PRIVATE_PROMPT_DO_NOT_LEAK_9f8e7d';
const ROLE_SENTINEL = 'SENTINEL_ROLE_BRIEF_DO_NOT_LEAK_6c5b4a';
const RUBRIC_SENTINEL = 'SENTINEL_RUBRIC_DO_NOT_LEAK_3a2b1c';
const DOC_SENTINEL = 'SENTINEL_REFERENCE_DOC_DO_NOT_LEAK_778899';

const scenarioSessionFixture = {
  meetingId: MEETING_ID,
  scenarioId: '00000000-0000-4000-8000-0000000000s1',
  revision: 2,
  sessionMode: 'activity' as const,
  createdBy: 'host-1',
  createdAt: '2026-12-06T00:00:00.000Z',
  snapshot: {
    title: 'Crisis Negotiation',
    briefing: 'Resolve a shipping delay under time pressure.',
    category: 'negotiation',
    instructions: PRIVATE_SENTINEL,
    roles: [
      { name: 'Buyer', controller: 'human' as const, brief: ROLE_SENTINEL },
      { name: 'Supplier', controller: 'human' as const, brief: DOC_SENTINEL },
    ],
    rubric: RUBRIC_SENTINEL,
  },
};

const reservedContext = {
  chat: [
    { body: 'Help us summarize the shipping terms.', displayName: 'Alex' },
  ],
  prompt: 'Help us summarize the shipping terms.',
  meetingContext: {
    observedAt: '2026-12-06T00:00:00.000Z',
    participantCount: 2,
    deviceCount: 2,
    participants: [{ displayName: 'Alex', role: 'host' }],
  },
  search: true as const,
  searchNames: ['Alex'],
  searchChat: ['shipping terms'],
};

function makeAccess(
  mode: 'dedicated' | 'activity' | null,
  overrides: Record<string, unknown> = {}
) {
  return {
    user: { id: 'host-1' },
    guest: false,
    isHost: true,
    scenarioRoom: mode === 'dedicated',
    scenarioSessionMode: mode,
    meeting: {
      id: MEETING_ID,
      ws_id: WS,
      name: 'Parley Negotiation',
      creator_id: 'host-1',
    },
    ...overrides,
  } as unknown as Parameters<typeof generateMeetAssistant>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  f.authority.mockResolvedValue({ apiKey: 'key', billingWorkspaceId: WS });
  f.attendeeAuthority.mockResolvedValue('key');
  f.fence.mockResolvedValue(undefined);
  f.payer.mockResolvedValue({
    workspaceId: WS,
    models: {},
    revalidate: undefined,
    sourceKind: undefined,
  });
  f.readSettings.mockResolvedValue(null);
  f.getScenarioSession.mockResolvedValue(scenarioSessionFixture);
  f.workspaceAllowsSearch.mockResolvedValue(true);
  f.verifyMembership.mockResolvedValue({ ok: true });
  f.getPermissions.mockResolvedValue({ withoutPermission: () => false });
  f.personalWorkspace.mockResolvedValue(WS);
  f.readReceipt.mockResolvedValue(null);
  f.recoveryAvailable.mockResolvedValue(true);
  f.getChatModel.mockResolvedValue({
    id: 'google/gemini-2.5-flash',
    providerModelId: 'gemini-2.5-flash',
  });
  f.admitCredits.mockResolvedValue({ cap: 1000, remainingCredits: 5000 });
  f.room.mockImplementation(async (_access, body: { action: string }) =>
    body.action === 'ai.reserve' ? reservedContext : { ok: true }
  );
  f.runAttempt.mockImplementation(
    async (
      options: { allowSearch: boolean },
      run: (cap: number, allowSearch: boolean, billing: unknown) => unknown
    ) => run(1000, options.allowSearch, undefined)
  );
  f.answer.mockResolvedValue({
    text: 'Here is a neutral framing of the shipping delay.',
    costUsd: 0.001,
    searchCount: 0,
    usage: { available: true, inputTokens: 100, outputTokens: 50 },
  });
});

describe('INV-17: scenario room-chat prompt contains only public card fields and fails closed', () => {
  it('resolveRoomScenarioPrompt includes public card and excludes all private sentinels', async () => {
    const hostPrompt = await resolveRoomScenarioPrompt(MEETING_ID);
    const attendeePrompt = await resolveRoomScenarioPrompt(MEETING_ID, true);

    expect(hostPrompt).toContain('Crisis Negotiation');
    expect(hostPrompt).toContain(
      'Resolve a shipping delay under time pressure.'
    );
    expect(hostPrompt).toContain('Buyer');
    expect(hostPrompt).toContain('Supplier');
    for (const sentinel of [
      PRIVATE_SENTINEL,
      ROLE_SENTINEL,
      RUBRIC_SENTINEL,
      DOC_SENTINEL,
    ]) {
      expect(hostPrompt).not.toContain(sentinel);
      expect(attendeePrompt).not.toContain(sentinel);
    }
    expect(attendeePrompt).toContain(MIRA_ATTENDEE_POLL_GUARDRAIL);
  });

  it('resolveRoomScenarioPrompt fails closed with 503 when snapshot is missing or errors', async () => {
    f.getScenarioSession.mockResolvedValueOnce(null);
    await expect(resolveRoomScenarioPrompt(MEETING_ID)).rejects.toMatchObject({
      status: 503,
    });

    f.getScenarioSession.mockRejectedValueOnce(new Error('db down'));
    await expect(resolveRoomScenarioPrompt(MEETING_ID)).rejects.toMatchObject({
      status: 503,
    });
  });

  it('generateMeetAssistant passes only public scenario prompt for both host and attendee turns', async () => {
    await generateMeetAssistant(makeAccess('dedicated'), {
      messageId: 'm-host',
      timezone: 'UTC',
      search: 'requested',
    });
    const hostOptions = f.answer.mock.calls[0]?.at(-1) as Record<
      string,
      unknown
    >;
    const hostInstructions = String(hostOptions.scenarioInstructions ?? '');
    expect(hostInstructions).toContain('Crisis Negotiation');
    for (const sentinel of [
      PRIVATE_SENTINEL,
      ROLE_SENTINEL,
      RUBRIC_SENTINEL,
      DOC_SENTINEL,
    ]) {
      expect(hostInstructions).not.toContain(sentinel);
    }

    await generateMeetAssistant(
      makeAccess('activity', { isHost: false, user: { id: 'attendee-1' } }),
      {
        messageId: 'm-attendee',
        timezone: 'UTC',
        attendee: true,
      }
    );
    const attendeeOptions = f.answer.mock.calls[1]?.at(-1) as Record<
      string,
      unknown
    >;
    const attendeeInstructions = String(
      attendeeOptions.scenarioInstructions ?? ''
    );
    expect(attendeeInstructions).toContain('Crisis Negotiation');
    expect(attendeeInstructions).toContain(MIRA_ATTENDEE_POLL_GUARDRAIL);
    for (const sentinel of [
      PRIVATE_SENTINEL,
      ROLE_SENTINEL,
      RUBRIC_SENTINEL,
      DOC_SENTINEL,
    ]) {
      expect(attendeeInstructions).not.toContain(sentinel);
    }
  });
});

describe('INV-18: scenario room chat blocks proactive Mira, search, and workspace tools', () => {
  it.each(['dedicated', 'activity'] as const)(
    'refuses proactive Mira with 403 MIRA_PROACTIVE_DISABLED before ai.reserve in %s mode',
    async (mode) => {
      await expect(
        generateMeetAssistant(makeAccess(mode), {
          messageId: 'm-proactive',
          timezone: 'UTC',
          proactive: true,
        })
      ).rejects.toMatchObject({
        status: 403,
        code: 'MIRA_PROACTIVE_DISABLED',
      });
      expect(f.room).not.toHaveBeenCalled();
      expect(f.answer).not.toHaveBeenCalled();
    }
  );

  it.each(['dedicated', 'activity'] as const)(
    'forces Google Search OFF, disables workspaceTools, and tags activity=scenario in %s mode',
    async (mode) => {
      await generateMeetAssistant(makeAccess(mode), {
        messageId: `m-${mode}`,
        timezone: 'UTC',
        search: 'requested',
      });

      expect(f.createWorkspaceTools).not.toHaveBeenCalled();
      expect(f.runAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          allowSearch: false,
          activity: 'scenario',
        }),
        expect.any(Function)
      );
      expect(f.answer.mock.calls[0]?.at(-1)).toMatchObject({
        allowSearch: false,
        search: false,
        automaticSearch: false,
        searchPrivacy: undefined,
        workspaceTools: undefined,
      });
      const reserveCall = f.room.mock.calls.find(
        ([, body]) => (body as { action: string }).action === 'ai.reserve'
      );
      expect(reserveCall?.[1]).not.toHaveProperty('search', true);
    }
  );
});

describe('INV-19 & INV-25: personal Mira chat in scenario mode disables search, injects no scenario text, and tags activity=scenario', () => {
  it('forces Google Search OFF and tags activity=scenario with zero scenario prompt injection', async () => {
    const allowPublicSearch = vi.fn().mockResolvedValue(true);
    await answerPersonalMeetChat(
      {
        userId: 'participant-1',
        meeting: {
          id: MEETING_ID,
          ws_id: WS,
          creator_id: 'host-1',
          name: 'Parley Negotiation',
        },
        scenario: true,
      },
      {
        question: 'How should I open my response?',
        timezone: 'UTC',
        history: [],
      },
      {
        checkConsent: async () => undefined,
        allowPublicSearch,
      }
    );

    expect(f.runAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        privateChat: true,
        allowSearch: false,
        activity: 'scenario',
      }),
      expect.any(Function)
    );
    const options = f.answer.mock.calls[0]?.at(-1) as Record<string, unknown>;
    expect(options.allowSearch).toBe(false);
    expect(options.automaticSearch).toBe(false);
    expect(options.scenarioInstructions).toBeUndefined();
    expect(await (options.beforeSearch as () => Promise<boolean>)()).toBe(
      false
    );
    expect(allowPublicSearch).not.toHaveBeenCalled();

    // INV-25: billing payload carries activity='scenario' and zero scenario text.
    const serializedAttempt = JSON.stringify(f.runAttempt.mock.calls[0]?.[0]);
    expect(serializedAttempt).toContain('"activity":"scenario"');
    expect(serializedAttempt).not.toContain('Crisis Negotiation');
    expect(serializedAttempt).not.toContain(PRIVATE_SENTINEL);
  });
});
