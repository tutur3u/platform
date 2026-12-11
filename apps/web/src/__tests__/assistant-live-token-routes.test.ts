import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  releaseMint: vi.fn(),
  reserveLiveMint: vi.fn(),
  rpc: vi.fn(),
  resolveMobileLiveBillingWorkspace: vi.fn(),
  assistantChatScopeKey: vi.fn((chatId: string) => `assistant:${chatId}`),
  beginLiveBillingSession: vi.fn(),
  buildLiveMiraPrompt: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  createDashboardLiveRelay: vi.fn(),
  createConstrainedLiveToken: vi.fn(),
  ensureAssistantLiveChat: vi.fn(),
  getWorkspaceTier: vi.fn(),
  isFeatureAvailable: vi.fn(),
  loadAssistantLiveSeedHistory: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  resolveWorkspaceIdForPrincipal: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  serverLoggerError: vi.fn(),
  settleLiveBillingSession: vi.fn(),
  validateAiTempAuthRequest: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

// Run the real eligibility decision over the mocked tier and mint config;
// credits and workspace naming are fixed fixtures.
vi.mock('@tuturuuu/ai/chat/ai-data-consent', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/ai/chat/ai-data-consent')
  >()),
  hasAiDataConsent: vi.fn(async () => true),
}));

vi.mock('@/lib/live/eligibility', async () => {
  const actual = await vi.importActual<typeof import('@/lib/live/eligibility')>(
    '@/lib/live/eligibility'
  );
  const helper = await import('@tuturuuu/utils/workspace-helper');
  const mintCap = await import('@/lib/live/mint-cap');
  return {
    ...actual,
    resolveStrictWorkspaceTier: async (wsId: string) =>
      (await helper.getWorkspaceTier(wsId, { useAdmin: true })) as string,
    resolveLiveEligibility: (args: { userId: string; billingWsId: string }) =>
      actual.resolveLiveEligibility(args, {
        getTier: async (wsId) =>
          (await helper.getWorkspaceTier(wsId, { useAdmin: true })) as string,
        getCredits: async () => ({ packCredits: 0, includedRemaining: 10_000 }),
        getWorkspace: async () => ({ name: 'Personal', personal: true }),
        readConfig: () => mintCap.readLiveMintConfig(),
      }),
  };
});
vi.mock('@/lib/live/mint-cap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live/mint-cap')>()),
  readLiveMintConfig: () => ({
    freeSessionSeconds: 180,
    actorDailyMints: 10,
    dailyBudgetMicroUsd: 50_000_000,
    usdPerMinuteMicroUsd: 36_800,
    killSwitch: false,
    actorMaxConcurrent: 1,
  }),
  reserveLiveMint: (...args: unknown[]) => mocks.reserveLiveMint(...args),
}));
vi.mock('@/lib/live/mobile-billing', () => ({
  resolveMobileLiveBillingWorkspace: (...args: unknown[]) =>
    mocks.resolveMobileLiveBillingWorkspace(...args),
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
  createClient: (...args: Parameters<typeof mocks.createClient>) =>
    mocks.createClient(...args),
}));

vi.mock('@/lib/live/mira-prompt', () => ({
  buildLiveMiraPrompt: (...args: unknown[]) =>
    mocks.buildLiveMiraPrompt(...args),
}));

vi.mock('@/lib/live/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live/billing')>()),
  beginLiveBillingSession: mocks.beginLiveBillingSession,
  settleLiveBillingSession: mocks.settleLiveBillingSession,
}));

vi.mock('@/lib/live/dashboard-relay', () => ({
  createDashboardLiveRelay: mocks.createDashboardLiveRelay,
}));

vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  validateAiTempAuthRequest: (
    ...args: Parameters<typeof mocks.validateAiTempAuthRequest>
  ) => mocks.validateAiTempAuthRequest(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceTier: (...args: Parameters<typeof mocks.getWorkspaceTier>) =>
    mocks.getWorkspaceTier(...args),
  normalizeWorkspaceId: (
    ...args: Parameters<typeof mocks.normalizeWorkspaceId>
  ) => mocks.normalizeWorkspaceId(...args),
  resolveWorkspaceIdForPrincipal: (...args: unknown[]) =>
    mocks.resolveWorkspaceIdForPrincipal(...args),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof mocks.verifyWorkspaceMembershipType>
  ) => mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@/lib/feature-tiers', () => ({
  isFeatureAvailable: (...args: Parameters<typeof mocks.isFeatureAvailable>) =>
    mocks.isFeatureAvailable(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: {
    error: (...args: Parameters<typeof mocks.serverLoggerError>) =>
      mocks.serverLoggerError(...args),
  },
}));

vi.mock('@/lib/live/assistant-history', () => ({
  ensureAssistantLiveChat: (
    ...args: Parameters<typeof mocks.ensureAssistantLiveChat>
  ) => mocks.ensureAssistantLiveChat(...args),
  loadAssistantLiveSeedHistory: (
    ...args: Parameters<typeof mocks.loadAssistantLiveSeedHistory>
  ) => mocks.loadAssistantLiveSeedHistory(...args),
}));

vi.mock('@/lib/live/assistant-tools', () => ({
  ASSISTANT_LIVE_MODEL: 'gemini-3.1-flash-live-preview',
  ASSISTANT_LIVE_TOOL_CONFIG: {
    functionCallingConfig: { mode: 'AUTO' },
  },
  ASSISTANT_LIVE_TOOL_DECLARATIONS: [],
  ASSISTANT_SYSTEM_INSTRUCTION: 'assistant instruction',
  DASHBOARD_LIVE_TOOL_DECLARATIONS: [{ name: 'get_tasks' }],
  DASHBOARD_LIVE_SYSTEM_INSTRUCTION: 'assistant instruction',
}));

vi.mock('@/lib/live/session-scope', () => ({
  assistantChatScopeKey: (
    ...args: Parameters<typeof mocks.assistantChatScopeKey>
  ) => mocks.assistantChatScopeKey(...args),
  WEB_ASSISTANT_LIVE_SCOPE_KEY: 'web-assistant-live',
}));

vi.mock('@/lib/live/token-builder', () => ({
  createConstrainedLiveToken: (
    ...args: Parameters<typeof mocks.createConstrainedLiveToken>
  ) => mocks.createConstrainedLiveToken(...args),
  LIVE_TOKEN_LIFETIME_MS: 5 * 60 * 1000,
}));

import { POST as assistantLiveTokenPOST } from '@/app/api/v1/assistant/live/token/route';
import { POST as webLiveTokenPOST } from '@/app/api/v1/live/token/route';
import { POST as webLiveUsagePOST } from '@/app/api/v1/live/usage/route';

function postRequest(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('assistant live token routes', () => {
  const requestSupabase = { auth: {}, from: vi.fn() };
  const mintExpiresAt = '2099-01-01T00:03:00.000Z';

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reserveLiveMint.mockResolvedValue({
      mintId: 'synthetic-mint',
      release: mocks.releaseMint,
      freeSessionSeconds: 180,
      expiresAt: mintExpiresAt,
      reservedMicroUsd: 110_400,
    });
    mocks.resolveMobileLiveBillingWorkspace.mockResolvedValue(
      'personal-workspace-id'
    );
    mocks.createClient.mockResolvedValue(requestSupabase);
    mocks.buildLiveMiraPrompt.mockResolvedValue(
      'Personalized shared Chat prompt'
    );
    mocks.createAdminClient.mockResolvedValue({
      from: vi.fn(),
      schema: vi.fn(() => ({ rpc: mocks.rpc })),
    });
    mocks.rpc.mockReset().mockResolvedValue({ data: true, error: null });
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: 'user-1', email: 'user@example.com' },
      authError: null,
    });
    mocks.validateAiTempAuthRequest.mockResolvedValue({ status: 'missing' });
    mocks.normalizeWorkspaceId.mockResolvedValue('personal-workspace-id');
    mocks.resolveWorkspaceIdForPrincipal.mockResolvedValue(
      'personal-workspace-id'
    );
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.getWorkspaceTier.mockResolvedValue('PRO');
    mocks.isFeatureAvailable.mockReturnValue(true);
    mocks.createConstrainedLiveToken.mockResolvedValue('ephemeral-token');
    mocks.ensureAssistantLiveChat.mockResolvedValue({ id: 'chat-1' });
    mocks.loadAssistantLiveSeedHistory.mockResolvedValue([]);
    mocks.beginLiveBillingSession.mockResolvedValue({
      liveSessionId: '00000000-0000-4000-8000-000000000001',
      reservationId: 'reservation-1',
      reservedCredits: 1000,
    });
    mocks.settleLiveBillingSession.mockResolvedValue({
      billedCredits: 125,
      closed: false,
      providerCostUsd: 0.01,
      remainingReservedCredits: 875,
    });
  });

  it('normalizes the web live token workspace with the request Supabase client', async () => {
    const response = await webLiveTokenPOST(
      postRequest('/api/v1/live/token', {
        creditSource: 'workspace',
        creditWsId: 'personal',
        wsId: 'personal',
      }) as Parameters<typeof webLiveTokenPOST>[0]
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        liveSessionId: '00000000-0000-4000-8000-000000000001',
        model: 'gemini-3.8-live',
        reservedCredits: 1000,
        scopeKey: 'assistant:web-dashboard:3.8:flash',
        token: 'ephemeral-token',
      })
    );
    expect(mocks.normalizeWorkspaceId).toHaveBeenCalledWith(
      'personal',
      requestSupabase,
      expect.any(Request)
    );
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
      wsId: 'personal-workspace-id',
      userId: 'user-1',
      supabase: requestSupabase,
    });
  });

  it.each(['flash', 'pro'] as const)(
    'binds %s to the same billing and token model',
    async (mode) => {
      const response = await webLiveTokenPOST(
        postRequest('/api/v1/live/token', {
          creditSource: 'workspace',
          wsId: 'personal',
          mode,
        }) as Parameters<typeof webLiveTokenPOST>[0]
      );
      const model =
        mode === 'pro'
          ? 'gemini-3.8-live-extended-thinking'
          : 'gemini-3.8-live';
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        model,
        scopeKey: `assistant:web-dashboard:3.8:${mode}`,
      });
      expect(mocks.beginLiveBillingSession).toHaveBeenCalledWith(
        expect.objectContaining({ model })
      );
      expect(mocks.createConstrainedLiveToken).toHaveBeenCalledWith(
        expect.objectContaining({
          model,
          systemInstruction: 'Personalized shared Chat prompt',
          tools: [
            {
              functionDeclarations: [
                { name: 'get_tasks', behavior: 'NON_BLOCKING' },
              ],
            },
            { googleSearch: {} },
          ],
        })
      );
    }
  );

  it('loads personalization for the authenticated actor and access workspace before billing', async () => {
    const response = await webLiveTokenPOST(
      postRequest('/api/v1/live/token', {
        creditSource: 'workspace',
        wsId: 'personal',
        timezone: 'Asia/Ho_Chi_Minh',
      }) as Parameters<typeof webLiveTokenPOST>[0]
    );
    expect(response.status).toBe(200);
    expect(mocks.buildLiveMiraPrompt).toHaveBeenCalledWith({
      supabase: requestSupabase,
      user: { id: 'user-1', email: 'user@example.com' },
      wsId: 'personal-workspace-id',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(mocks.buildLiveMiraPrompt.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.beginLiveBillingSession.mock.invocationCallOrder[0]!
    );
  });

  it('does not reserve credits or mint an unpersonalized token when context fails', async () => {
    mocks.buildLiveMiraPrompt.mockRejectedValueOnce(
      new Error('Context unavailable')
    );
    const response = await webLiveTokenPOST(
      postRequest('/api/v1/live/token', {
        creditSource: 'workspace',
        wsId: 'personal',
      }) as Parameters<typeof webLiveTokenPOST>[0]
    );
    expect(response.status).toBe(500);
    expect(mocks.beginLiveBillingSession).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('rejects unsupported modes before billing', async () => {
    const response = await webLiveTokenPOST(
      postRequest('/api/v1/live/token', {
        creditSource: 'workspace',
        wsId: 'personal',
        mode: 'unknown',
      }) as Parameters<typeof webLiveTokenPOST>[0]
    );
    expect(response.status).toBe(400);
    expect(mocks.beginLiveBillingSession).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('normalizes the assistant live token workspace with the request Supabase client', async () => {
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      token: 'ephemeral-token',
      chatId: 'chat-1',
      scopeKey: 'assistant:chat-1',
      model: 'gemini-3.8-live',
      expiresAt: mintExpiresAt,
      liveSessionId: '00000000-0000-4000-8000-000000000001',
      reservedCredits: 1000,
      sessionHandle: null,
      seedHistory: [],
      toolProtocol: 'legacy',
    });
    expect(mocks.normalizeWorkspaceId).toHaveBeenCalledWith(
      'personal',
      requestSupabase
    );
    expect(mocks.ensureAssistantLiveChat).toHaveBeenCalledWith({
      supabase: requestSupabase,
      userId: 'user-1',
      chatId: undefined,
      model: 'gemini-3.8-live',
    });
    expect(mocks.loadAssistantLiveSeedHistory).toHaveBeenCalledWith({
      chat: { id: 'chat-1' },
      userId: 'user-1',
    });
  });

  describe.each(['PGRST202', '42883'])('missing mark RPC (%s)', (code) => {
    it.each(['dashboard', 'assistant', 'QA relay'] as const)(
      'withholds the %s token and releases the reservation',
      async (path) => {
        const prepare = vi.fn().mockResolvedValue({
          status: 'ready',
          token: 'relay-ticket',
        });
        if (path === 'QA relay') {
          mocks.createDashboardLiveRelay.mockReturnValueOnce({
            baseUrl: 'http://127.0.0.1:8799/live-qa',
            prepare,
          });
        }
        mocks.rpc
          .mockResolvedValueOnce({ data: null, error: { code } })
          .mockResolvedValueOnce({
            data: [{ success: true, closed: true, billed_credits: 0 }],
            error: null,
          });

        const response =
          path === 'assistant'
            ? await assistantLiveTokenPOST(
                postRequest('/api/v1/assistant/live/token', {
                  wsId: 'personal',
                  forceFresh: true,
                })
              )
            : await webLiveTokenPOST(
                postRequest('/api/v1/live/token', {
                  wsId: 'personal',
                  creditSource: 'workspace',
                  ...(path === 'QA relay' ? { transport: 'qa-relay-v1' } : {}),
                }) as Parameters<typeof webLiveTokenPOST>[0]
              );

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({
          code: 'LIVE_TOKEN_MARK_FAILED',
          error: 'Unable to record Live token issuance.',
        });
        expect(mocks.createConstrainedLiveToken).toHaveBeenCalledOnce();
        const rpcParams = {
          p_live_session_id: '00000000-0000-4000-8000-000000000001',
          p_user_id: 'user-1',
        };
        expect(mocks.rpc.mock.calls).toEqual([
          ['mark_ai_live_token_issued', rpcParams],
          ['abort_ai_live_session', rpcParams],
        ]);
        expect(mocks.releaseMint).toHaveBeenCalledOnce();
        if (path === 'QA relay') {
          expect(prepare).toHaveBeenCalledExactlyOnceWith({
            model: expect.any(String),
            token: 'ephemeral-token',
          });
          expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.rpc.mock.invocationCallOrder[0]!
          );
        }
      }
    );
  });

  it('returns stage durations without caching the scoped token', async () => {
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const serverTiming = response.headers.get('Server-Timing') ?? '';
    for (const stage of [
      'auth',
      'session',
      'workspace',
      'access',
      'prompt',
      'history',
      'mint',
      'total',
    ]) {
      expect(serverTiming).toMatch(new RegExp(`(^|, )${stage};dur=\\d`));
    }
    expect(serverTiming).not.toContain('ephemeral-token');
  });

  it('overlaps independent startup stages instead of awaiting them serially', async () => {
    const deferred = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };
    const flush = () => new Promise((done) => setTimeout(done, 0));
    const membership = deferred<{ ok: boolean }>();
    const tier = deferred<string>();
    const prompt = deferred<string>();
    const chat = deferred<{ id: string }>();
    mocks.verifyWorkspaceMembershipType.mockReturnValueOnce(membership.promise);
    mocks.getWorkspaceTier.mockReturnValueOnce(tier.promise);
    mocks.buildLiveMiraPrompt.mockReturnValueOnce(prompt.promise);
    mocks.ensureAssistantLiveChat.mockReturnValueOnce(chat.promise);

    const pending = assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );
    await flush();
    // Membership gates every admin-backed read, so the tier waits for it.
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledOnce();
    expect(mocks.getWorkspaceTier).not.toHaveBeenCalled();
    membership.resolve({ ok: true });
    await flush();
    expect(mocks.getWorkspaceTier).toHaveBeenCalled();
    expect(mocks.ensureAssistantLiveChat).not.toHaveBeenCalled();
    expect(mocks.buildLiveMiraPrompt).not.toHaveBeenCalled();

    tier.resolve('PRO');
    await flush();
    // Prompt and chat preparation both start before either is released.
    await vi.waitFor(() => {
      expect(mocks.buildLiveMiraPrompt).toHaveBeenCalledOnce();
      expect(mocks.ensureAssistantLiveChat).toHaveBeenCalledOnce();
    });
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();

    chat.resolve({ id: 'chat-1' });
    await flush();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
    prompt.resolve('prompt');
    expect((await pending).status).toBe(200);
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledOnce();
  });

  it('does not create a chat or build a prompt for non-members', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValueOnce({ ok: false });
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', { wsId: 'personal' })
    );
    expect(response.status).toBe(403);
    expect(mocks.ensureAssistantLiveChat).not.toHaveBeenCalled();
    expect(mocks.buildLiveMiraPrompt).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('does not create a chat or mint a token below the PRO tier', async () => {
    mocks.isFeatureAvailable.mockReturnValueOnce(false);
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', { wsId: 'personal' })
    );
    expect(response.status).toBe(403);
    expect(mocks.ensureAssistantLiveChat).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('skips seed history when a stored provider handle can resume', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { session_handle: 'resume-handle' },
      error: null,
    });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      maybeSingle,
    };
    requestSupabase.from.mockReturnValueOnce(query);
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', { wsId: 'personal' })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sessionHandle: 'resume-handle',
      seedHistory: [],
    });
    expect(mocks.loadAssistantLiveSeedHistory).not.toHaveBeenCalled();
  });

  it('scopes temporary-auth personalization to the verified actor without cookie auth', async () => {
    const admin = { from: vi.fn() };
    mocks.createAdminClient.mockResolvedValueOnce(admin);
    mocks.validateAiTempAuthRequest.mockResolvedValueOnce({
      status: 'valid',
      context: { user: { id: 'temp-user' }, wsId: 'personal-workspace-id' },
    });
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );
    expect(response.status).toBe(200);
    expect(mocks.resolveWorkspaceIdForPrincipal).toHaveBeenCalledWith({
      authorizationClient: admin,
      principal: { id: 'temp-user', email: null },
      wsId: 'personal',
    });
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith({
      supabase: admin,
      userId: 'temp-user',
      wsId: 'personal-workspace-id',
    });
    expect(mocks.buildLiveMiraPrompt).toHaveBeenCalledWith({
      supabase: admin,
      user: { id: 'temp-user' },
      wsId: 'personal-workspace-id',
      dashboard: false,
      toolProtocol: 'legacy',
    });
    expect(mocks.resolveAuthenticatedSessionUser).not.toHaveBeenCalled();
  });

  it('rejects temporary-auth workspace scope mismatches before chat or prompt reads', async () => {
    mocks.validateAiTempAuthRequest.mockResolvedValueOnce({
      status: 'valid',
      context: { user: { id: 'temp-user' }, wsId: 'other-workspace' },
    });
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );
    expect(response.status).toBe(403);
    expect(mocks.ensureAssistantLiveChat).not.toHaveBeenCalled();
    expect(mocks.buildLiveMiraPrompt).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('does not mint a token when required seed history fails', async () => {
    mocks.loadAssistantLiveSeedHistory.mockRejectedValueOnce(
      new Error('History unavailable')
    );
    const response = await assistantLiveTokenPOST(
      postRequest('/api/v1/assistant/live/token', {
        wsId: 'personal',
        forceFresh: true,
      })
    );
    expect(response.status).toBe(500);
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('settles authenticated cumulative Live usage without caching', async () => {
    const usage = {
      inputAudioTokens: 100,
      inputImageTokens: 0,
      inputTextTokens: 20,
      inputVideoTokens: 0,
      outputAudioTokens: 80,
      outputTextTokens: 15,
      searchQueries: 1,
      thinkingTokens: 5,
    };
    const response = await webLiveUsagePOST(
      postRequest('/api/v1/live/usage', {
        close: false,
        liveSessionId: '00000000-0000-4000-8000-000000000001',
        sequence: 2,
        usage,
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.settleLiveBillingSession).toHaveBeenCalledWith({
      close: false,
      liveSessionId: '00000000-0000-4000-8000-000000000001',
      sequence: 2,
      usage,
      userId: 'user-1',
    });
  });
});
