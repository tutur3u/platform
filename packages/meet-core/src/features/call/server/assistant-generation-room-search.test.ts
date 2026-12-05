import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  authority: vi.fn(),
  fence: vi.fn(),
  payer: vi.fn(),
  room: vi.fn(),
  answer: vi.fn(),
  searchFlag: vi.fn(),
  billing: 'credits' as 'credits' | 'byok',
  workspaceSearch: vi.fn(),
  privacy: vi.fn(),
  runAllowSearch: true,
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
      credential: { providerOptions: {}, billing: f.billing },
      requestId: 'request',
    }),
  }),
}));
vi.mock('./meet-chat-attempt', () => ({
  admitMeetChatCredits: vi.fn(),
  // Billing admits Search only when the caller asked for it and credits cover it.
  runMeetChatAttempt: (
    options: { allowSearch: boolean },
    run: (cap: number, allowSearch: boolean, billing: unknown) => unknown
  ) => run(1000, options.allowSearch && f.runAllowSearch, undefined),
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
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { name: 'Acme' } }) }),
      }),
    }),
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({ withoutPermission: () => true }),
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('./chat-billing', () => ({
  withObservedUsage: (error: unknown) => error,
}));
vi.mock('./chat-model', () => ({ getMeetChatModel: vi.fn() }));
vi.mock('./room-search-privacy', () => ({ roomSearchPrivacy: f.privacy }));
vi.mock('./room-search-projects', () => ({
  readMeetingSearchProjects: async () => [],
  readSearchWorkspaceNames: async () => ['Acme'],
}));
vi.mock('./mira-search-flag', () => ({
  isMeetMiraSearchEnabled: f.searchFlag,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: f.workspaceSearch,
}));
vi.mock('./room-service', () => ({
  callRoomService: f.room,
  personalWorkspace: async () => 'personal',
}));
vi.mock('./room-chat-billing-receipt', () => ({
  readRoomChatBilling: vi.fn(),
  reconcileRoomChatBilling: vi.fn(),
  roomBillingRequestId: vi.fn(),
  roomChatRecoveryAvailable: vi.fn(),
  finalizeRoomChatBilling: vi.fn(),
}));

import { generateMeetAssistant } from './assistant-generation';

const WS = '00000000-0000-4000-8000-0000000000b1';
const PAYER = '00000000-0000-4000-8000-0000000000c1';
const access = {
  user: { id: 'asker' },
  guest: false,
  isHost: false,
  meeting: { id: 'meeting', ws_id: WS, name: 'Biology', creator_id: 'host' },
} as unknown as Parameters<typeof generateMeetAssistant>[0];
const privacy = { names: ['Asker'], quoted: [] };
const STOP = new Error('answer captured');

const reserved = (search?: true | 'rate_limited') => ({
  chat: [{ body: '@mira GOOGL price?', displayName: 'Asker' }],
  prompt: '@mira GOOGL price?',
  meetingContext: {
    observedAt: '2026-12-04T00:00:00.000Z',
    participantCount: 2,
    deviceCount: 2,
    participants: [],
  },
  searchNames: ['Asker'],
  ...(search ? { search } : {}),
  ...(search === true ? { searchChat: [] } : {}),
});

const ask = (extra: Record<string, unknown> = {}) =>
  generateMeetAssistant(access, {
    messageId: 'question',
    timezone: 'UTC',
    ...extra,
  } as Parameters<typeof generateMeetAssistant>[1]).catch((error) => {
    if (error !== STOP) throw error;
  });

const reserve = () =>
  f.room.mock.calls.find(
    ([, body]) => (body as { action: string }).action === 'ai.reserve'
  )?.[1];
const answerOptions = () =>
  f.answer.mock.calls[0]?.[5] as Record<string, unknown> | undefined;

let roomSearch: true | 'rate_limited' | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  f.runAllowSearch = true;
  f.billing = 'credits';
  roomSearch = true;
  f.searchFlag.mockReturnValue(true);
  f.workspaceSearch.mockResolvedValue(true);
  f.privacy.mockReturnValue(privacy);
  f.authority.mockResolvedValue({ apiKey: 'key', billingWorkspaceId: WS });
  f.fence.mockResolvedValue(undefined);
  f.payer.mockResolvedValue({
    workspaceId: PAYER,
    models: {},
    revalidate: undefined,
    sourceKind: undefined,
  });
  // The room admits a search only when the reserve asks for one.
  f.room.mockImplementation(
    async (_access, body: { action: string; search?: true }) =>
      body.action === 'ai.reserve'
        ? reserved(body.search ? roomSearch : undefined)
        : { ok: true }
  );
  f.answer.mockRejectedValue(STOP);
});

it('lets every room @mira question ground on Search without an opt-in', async () => {
  await ask();
  expect(reserve()).toMatchObject({ action: 'ai.reserve', search: true });
  expect(answerOptions()).toMatchObject({
    automaticSearch: true,
    search: false,
    allowSearch: true,
    searchPrivacy: privacy,
  });
});

it('keeps the explicit Search the web choice as a forced search', async () => {
  await ask({ search: 'requested' });
  expect(answerOptions()).toMatchObject({
    automaticSearch: false,
    search: true,
  });
});

it.each([
  ['the kill switch is set', () => f.searchFlag.mockReturnValue(false)],
  [
    'the workspace turned Search off',
    () => f.workspaceSearch.mockResolvedValue(false),
  ],
])('runs no search when %s', async (_, setup) => {
  setup();
  await ask();
  expect(reserve()).not.toHaveProperty('search');
  expect(answerOptions()).toMatchObject({
    automaticSearch: false,
    search: false,
  });
  expect(answerOptions()?.searchPrivacy).toBeUndefined();
});

it('answers quietly without Search when the room budget is spent', async () => {
  roomSearch = 'rate_limited';
  await ask();
  expect(answerOptions()).toMatchObject({ automaticSearch: false });
  expect(answerOptions()?.searchPrivacy).toBeUndefined();
});

it('passes the billing admission through, so credits gate the search', async () => {
  f.runAllowSearch = false;
  await ask();
  expect(answerOptions()).toMatchObject({
    automaticSearch: true,
    allowSearch: false,
  });
});

it('never searches for a proactive answer', async () => {
  f.room.mockImplementation(async (_access, body: { action: string }) =>
    body.action === 'ai.reserve'
      ? {
          ...reserved(),
          proactive: {
            confidence: 'strict',
            length: 'brief',
            language: 'auto',
          },
        }
      : { ok: true }
  );
  await ask({ proactive: true });
  expect(reserve()).not.toHaveProperty('search');
  expect(answerOptions()).toMatchObject({ automaticSearch: false });
});

it('checks the meeting and the paying workspace, and withholds Search when the payer turned it off', async () => {
  f.workspaceSearch.mockImplementation(
    async (_db: unknown, id: string) => id !== PAYER
  );
  await ask();
  expect(f.workspaceSearch.mock.calls.map(([, id]) => id).sort()).toEqual(
    [PAYER, WS].sort()
  );
  expect(reserve()).not.toHaveProperty('search');
  expect(answerOptions()).toMatchObject({ automaticSearch: false });
});

it('never searches for a workspace-key payer', async () => {
  f.payer.mockResolvedValue({
    workspaceId: PAYER,
    models: {},
    revalidate: undefined,
    sourceKind: 'workspace_key',
  });
  await ask();
  expect(f.workspaceSearch).not.toHaveBeenCalled();
  expect(reserve()).not.toHaveProperty('search');
  expect(answerOptions()).toMatchObject({ automaticSearch: false });
});

it('reserves no search credits for a BYOK credential', async () => {
  f.billing = 'byok';
  await ask();
  expect(answerOptions()).toMatchObject({ allowSearch: false });
});

describe('the MEET_MIRA_SEARCH_ENABLED kill switch', () => {
  const model = {
    id: 'google/gemini-3.1-flash-lite',
    providerModelId: 'gemini-3.1-flash-lite',
    inputPricePerToken: 0.25 / 1e6,
    outputPricePerToken: 1.5 / 1e6,
    cacheReadPricePerToken: null,
    tieredPricing: false,
  };

  /** Runs the captured room answer through the real chat and reads the Gemini request. */
  async function geminiRequestFor(flag: string) {
    const real =
      await vi.importActual<typeof import('./mira-search-flag')>(
        './mira-search-flag'
      );
    f.searchFlag.mockImplementation(real.isMeetMiraSearchEnabled);
    vi.stubEnv('MEET_MIRA_SEARCH_ENABLED', flag);
    await ask();
    const [chat, cap, prompt, , context, options] = f.answer.mock.calls[0]!;
    const sent: { systemInstruction?: unknown; tools?: unknown }[] = [];
    const actual = await vi.importActual<
      typeof import('@tuturuuu/ai/meetings/chat')
    >('@tuturuuu/ai/meetings/chat');
    await actual
      .answerMeetChat(chat, cap, prompt, model as never, context, {
        ...options,
        provider: {
          apiKey: 'synthetic',
          fetch: async (_url: RequestInfo | URL, init?: RequestInit) => {
            sent.push(JSON.parse(String(init?.body)));
            throw STOP;
          },
        },
      })
      .catch(() => undefined);
    expect(sent.length).toBeGreaterThan(0);
    return {
      system: JSON.stringify(sent[0]!.systemInstruction),
      tools: JSON.stringify(sent[0]!.tools ?? []),
      note: actual.ROOM_NO_SEARCH_PROMPT,
    };
  }

  afterEach(() => vi.unstubAllEnvs());

  it('sends a room answer the honest no-web note and no Search tool', async () => {
    const request = await geminiRequestFor('false');

    expect(reserve()).not.toHaveProperty('search');
    expect(request.system).toContain(JSON.stringify(request.note).slice(1, -1));
    expect(request.system).toContain('no live web access');
    expect(request.tools).not.toMatch(/google_?search/iu);
  });

  it('keeps the note out while Search is on', async () => {
    const request = await geminiRequestFor('true');

    expect(reserve()).toMatchObject({ search: true });
    expect(request.system).not.toContain(
      JSON.stringify(request.note).slice(1, -1)
    );
    expect(request.tools).toMatch(/google_?search/iu);
  });
});
