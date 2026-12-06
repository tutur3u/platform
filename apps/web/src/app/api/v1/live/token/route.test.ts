import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
  getWorkspaceTier: vi.fn(),
  buildLiveMiraPrompt: vi.fn(),
  createDashboardLiveRelay: vi.fn(),
  beginLiveBillingSession: vi.fn(),
  abortLiveBillingSession: vi.fn(),
  markLiveTokenIssued: vi.fn(),
  createConstrainedLiveToken: vi.fn(),
  readLiveMintConfig: vi.fn(),
  reserveLiveMint: vi.fn(),
  releaseMint: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => mocks);
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => mocks);
vi.mock('@tuturuuu/utils/workspace-helper', () => mocks);
vi.mock('@/lib/live/mira-prompt', () => mocks);
vi.mock('@/lib/live/dashboard-relay', () => mocks);
vi.mock('@/lib/live/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live/billing')>()),
  beginLiveBillingSession: mocks.beginLiveBillingSession,
  abortLiveBillingSession: mocks.abortLiveBillingSession,
  markLiveTokenIssued: mocks.markLiveTokenIssued,
}));
vi.mock('@/lib/live/token-builder', () => mocks);
// Route tests run the real eligibility decision over the mocked tier and
// mint configuration; credits and workspace naming are fixed fixtures.
vi.mock('@/lib/live/eligibility', async () => {
  const actual = await vi.importActual<typeof import('@/lib/live/eligibility')>(
    '@/lib/live/eligibility'
  );
  return {
    ...actual,
    resolveStrictWorkspaceTier: async (wsId: string) =>
      (await mocks.getWorkspaceTier(wsId, { useAdmin: true })) as string,
    resolveLiveEligibility: (args: { userId: string; billingWsId: string }) =>
      actual.resolveLiveEligibility(args, {
        getTier: async (wsId) =>
          (await mocks.getWorkspaceTier(wsId, { useAdmin: true })) as string,
        getCredits: async () => ({ packCredits: 0, includedRemaining: 10_000 }),
        getWorkspace: async () => ({ name: 'Personal', personal: true }),
        readConfig: () => mocks.readLiveMintConfig(),
      }),
  };
});
vi.mock('@/lib/live/mint-cap', () => ({
  ...mocks,
  LiveMintCapError: class extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      readonly retryAfter = 60
    ) {
      super(code);
    }
  },
}));
vi.mock('@/lib/live/assistant-tools', () => ({
  ASSISTANT_LIVE_TOOL_CONFIG: {},
  DASHBOARD_LIVE_TOOL_DECLARATIONS: [],
}));
import { LiveBillingError } from '@/lib/live/billing';
import { LiveMintCapError } from '@/lib/live/mint-cap';
import { POST } from './route';

const actor = '00000000-0000-4000-8000-000000000001';
let accessWs: string;
let billingWs: string;
const expiresAt = '2026-11-16T17:00:00.000Z';
const config = {
  freeSessionSeconds: 180,
  actorDailyMints: 10,
  dailyBudgetMicroUsd: 50_000_000,
  usdPerMinuteMicroUsd: 36_800,
  actorMaxConcurrent: 1,
  killSwitch: false,
};
function request(extra: Record<string, unknown> = {}) {
  return new Request('https://tuturuuu.com/api/v1/live/token', {
    method: 'POST',
    body: JSON.stringify({
      wsId: accessWs,
      creditSource: 'personal',
      transport: 'qa-relay-v1',
      ...extra,
    }),
  }) as NextRequest;
}

// Real route, fixture billing/provider/store boundaries. Redis atomicity and
// provider enforcement require their own qualification.
describe('web Live mint cap integration', () => {
  let credentialRevision = 0;
  beforeEach(() => {
    vi.resetAllMocks();
    const run = String(credentialRevision).padStart(12, '0');
    accessWs = `10000000-0000-4000-8000-${run}`;
    billingWs = `20000000-0000-4000-8000-${run}`;
    vi.stubEnv('GOOGLE_LIVE_MODEL', 'gemini-4-live');
    vi.stubEnv(
      'GOOGLE_GENERATIVE_AI_API_KEY',
      `fixture-${credentialRevision++}`
    );
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValue({ data: { id: billingWs }, error: null }),
    };
    mocks.createClient.mockResolvedValue({});
    mocks.createAdminClient.mockResolvedValue({ from: () => query });
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: actor },
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(accessWs);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.getWorkspaceTier.mockResolvedValue('FREE');
    mocks.readLiveMintConfig.mockReturnValue(config);
    mocks.reserveLiveMint.mockResolvedValue({
      release: mocks.releaseMint,
      mintId: 'fixture',
      freeSessionSeconds: 180,
      expiresAt,
      reservedMicroUsd: 110_400,
    });
    mocks.buildLiveMiraPrompt.mockResolvedValue('fixture');
    mocks.createDashboardLiveRelay.mockImplementation(() => {
      if (process.env.NODE_ENV === 'production') return;
      return {
        baseUrl: 'http://127.0.0.1:8799/live-qa',
        prepare: async ({ token }: { token: string }) => ({
          status: 'ready',
          token,
        }),
      };
    });
    mocks.beginLiveBillingSession.mockResolvedValue({
      liveSessionId: 'session',
      reservedCredits: 2000,
    });
    mocks.abortLiveBillingSession.mockResolvedValue({ closed: true });
    mocks.markLiveTokenIssued.mockResolvedValue(undefined);
    mocks.createConstrainedLiveToken.mockResolvedValue('fixture-token');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('uses the authoritative pool and exact admitted expiry with FREE resumption disabled', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.releaseMint).not.toHaveBeenCalled();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      expiresAt,
      model: 'gemini-4-live',
    });
    expect(mocks.getWorkspaceTier).toHaveBeenCalledWith(billingWs, {
      useAdmin: true,
    });
    expect(mocks.reserveLiveMint).toHaveBeenCalledWith({
      actorId: actor,
      isFree: true,
      config,
    });
    expect(mocks.beginLiveBillingSession).toHaveBeenCalledWith(
      expect.objectContaining({ expiresAt, billingWsId: billingWs })
    );
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledWith(
      expect.objectContaining({
        expiresAt,
        allowResumption: false,
        model: 'gemini-4-live',
      })
    );
    expect(mocks.reserveLiveMint.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.beginLiveBillingSession.mock.invocationCallOrder[0]!
    );
  });

  it('gives Gemini 4 and a mint-time fallback different resumption scopes', async () => {
    const preferred = await (await POST(request())).json();
    expect(preferred).toMatchObject({
      model: 'gemini-4-live',
      scopeKey: 'assistant:web-dashboard:gemini-4-live:flash',
    });
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('Model not found'), { status: 404 })
    );
    const fallback = await (await POST(request())).json();
    expect(fallback).toMatchObject({
      model: 'gemini-3.8-live',
      scopeKey: 'assistant:web-dashboard:3.8:flash',
    });
  });

  it('reuses a provider refusal across workspaces using the same credential', async () => {
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('Model not found'), { status: 404 })
    );
    const other = '00000000-0000-4000-8000-000000000004';
    expect(await (await POST(request())).json()).toMatchObject({
      model: 'gemini-3.8-live',
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(other);
    expect(await (await POST(request({ wsId: other }))).json()).toMatchObject({
      model: 'gemini-3.8-live',
    });
    expect(
      mocks.createConstrainedLiveToken.mock.calls.map(
        ([params]) => params.model
      )
    ).toEqual(['gemini-4-live', 'gemini-3.8-live', 'gemini-3.8-live']);
  });

  it('keeps an exact-model billing refusal inside its original workspace pair', async () => {
    mocks.beginLiveBillingSession.mockRejectedValueOnce(
      new LiveBillingError(
        'Model unavailable in this pool',
        'MODEL_NOT_ALLOWED',
        403
      )
    );
    const other = '00000000-0000-4000-8000-000000000005';
    expect(await (await POST(request())).json()).toMatchObject({
      model: 'gemini-3.8-live',
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(other);
    expect(await (await POST(request({ wsId: other }))).json()).toMatchObject({
      model: 'gemini-4-live',
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(accessWs);
    expect(await (await POST(request())).json()).toMatchObject({
      model: 'gemini-3.8-live',
    });
  });

  it('uses the previous model when pricing is missing without minting a new-model token', async () => {
    mocks.beginLiveBillingSession.mockRejectedValueOnce(
      new LiveBillingError('Missing price', 'PRICING_UNAVAILABLE', 500)
    );

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ model: 'gemini-3.8-live' });
    expect(mocks.beginLiveBillingSession).toHaveBeenCalledTimes(2);
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: 'gemini-3.8-live' })
    );
    expect(mocks.abortLiveBillingSession).not.toHaveBeenCalled();
    expect(mocks.reserveLiveMint).toHaveBeenCalledOnce();
  });

  it('uses the current provider model in production even with the QA override set', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ model: 'gemini-3.8-live' });
    expect(mocks.beginLiveBillingSession).toHaveBeenCalledOnce();
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: 'gemini-3.8-live' })
    );
  });

  it('closes the refused model reservation before retrying with the previous model', async () => {
    mocks.beginLiveBillingSession
      .mockResolvedValueOnce({
        liveSessionId: 'preferred',
        reservedCredits: 2000,
      })
      .mockResolvedValueOnce({
        liveSessionId: 'fallback',
        reservedCredits: 2000,
      });
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('Model quota exhausted'), { status: 429 })
    );

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      model: 'gemini-3.8-live',
      liveSessionId: 'fallback',
    });
    expect(mocks.abortLiveBillingSession).toHaveBeenCalledExactlyOnceWith({
      liveSessionId: 'preferred',
      userId: actor,
    });
    expect(
      mocks.abortLiveBillingSession.mock.invocationCallOrder[0]
    ).toBeLessThan(mocks.beginLiveBillingSession.mock.invocationCallOrder[1]!);
    expect(mocks.reserveLiveMint).toHaveBeenCalledOnce();
  });

  it('does not try a second reservation if releasing the first one fails', async () => {
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('Model quota exhausted'), { status: 429 })
    );
    mocks.abortLiveBillingSession.mockRejectedValueOnce(
      new Error('unavailable')
    );

    expect((await POST(request())).status).toBe(500);
    expect(mocks.beginLiveBillingSession).toHaveBeenCalledOnce();
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledOnce();
    expect(mocks.releaseMint).not.toHaveBeenCalled();
  });

  it('caches model denials for ten minutes on the same tenant and credential', async () => {
    vi.useFakeTimers();
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('PERMISSION_DENIED: model is not allowed'), {
        status: 403,
      })
    );
    const resultModel = async () =>
      (await (await POST(request())).json()).model;

    expect(await resultModel()).toBe('gemini-3.8-live');
    expect(await resultModel()).toBe('gemini-3.8-live');
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect(await resultModel()).toBe('gemini-4-live');

    expect(
      mocks.createConstrainedLiveToken.mock.calls.map(
        ([config]) => config.model
      )
    ).toEqual([
      'gemini-4-live',
      'gemini-3.8-live',
      'gemini-3.8-live',
      'gemini-4-live',
    ]);
  });

  it('does not reuse a cached denial after the server credential changes', async () => {
    mocks.createConstrainedLiveToken.mockRejectedValueOnce(
      Object.assign(new Error('Model is not found'), { status: 404 })
    );

    expect(await (await POST(request())).json()).toMatchObject({
      model: 'gemini-3.8-live',
    });
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'fixture-replacement-key');
    expect(await (await POST(request())).json()).toMatchObject({
      model: 'gemini-4-live',
    });
  });

  it.each(['Invalid API key', 'Caller access forbidden'])(
    'does not retry an unrelated provider denial (%s)',
    async (message) => {
      mocks.createConstrainedLiveToken.mockRejectedValueOnce(
        Object.assign(new Error(message), { status: 403 })
      );
      expect((await POST(request())).status).toBe(500);
      expect(mocks.createConstrainedLiveToken).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [429, 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED'],
    [429, 'LIVE_MINT_ACTOR_LIMIT'],
    [503, 'LIVE_MINT_DISABLED'],
    [503, 'LIVE_MINT_STORE_UNAVAILABLE'],
  ] as const)(
    'stops %s/%s before provider and allowance work',
    async (status, code) => {
      mocks.reserveLiveMint.mockRejectedValue(
        new LiveMintCapError(status, code, 120)
      );
      const response = await POST(request());
      expect(response.status).toBe(status);
      expect(response.headers.get('Retry-After')).toBe('120');
      expect(await response.json()).toMatchObject({ code });
      expect(mocks.beginLiveBillingSession).not.toHaveBeenCalled();
      expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
    }
  );

  it('refuses the expensive model for FREE before reserving', async () => {
    const response = await POST(request({ mode: 'pro' }));
    expect(response.status).toBe(403);
    expect(mocks.reserveLiveMint).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('allows paid model selection while still counting the actor mint', async () => {
    mocks.getWorkspaceTier.mockResolvedValue('PRO');
    expect((await POST(request({ mode: 'pro' }))).status).toBe(200);
    expect(mocks.reserveLiveMint).toHaveBeenCalledWith({
      actorId: actor,
      isFree: false,
      config,
    });
  });

  it('authorizes and bills the selected workspace when access was sent as Personal', async () => {
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) =>
      wsId === 'personal' ? billingWs : wsId
    );
    mocks.getWorkspaceTier.mockResolvedValue('PRO');

    const response = await POST(
      request({
        wsId: 'personal',
        creditSource: 'workspace',
        creditWsId: accessWs,
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledWith(
      expect.objectContaining({ userId: actor, wsId: accessWs })
    );
    expect(mocks.beginLiveBillingSession).toHaveBeenCalledWith(
      expect.objectContaining({ accessWsId: accessWs, billingWsId: accessWs })
    );
    expect(mocks.buildLiveMiraPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: accessWs })
    );
  });

  it('refuses to mint or reserve credits for a selected workspace without membership', async () => {
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) =>
      wsId === 'personal' ? billingWs : wsId
    );
    mocks.verifyWorkspaceMembershipType.mockImplementation(
      async ({ wsId }) => ({
        ok: wsId === billingWs,
      })
    );

    const response = await POST(
      request({
        wsId: 'personal',
        creditSource: 'workspace',
        creditWsId: accessWs,
      })
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ reason: 'role_not_allowed' });
    expect(mocks.getWorkspaceTier).not.toHaveBeenCalled();
    expect(mocks.reserveLiveMint).not.toHaveBeenCalled();
    expect(mocks.beginLiveBillingSession).not.toHaveBeenCalled();
    expect(mocks.createConstrainedLiveToken).not.toHaveBeenCalled();
  });

  it('releases the slot after a provider failure without retrying admission', async () => {
    mocks.createConstrainedLiveToken.mockRejectedValue(
      new Error('interrupted')
    );
    expect((await POST(request())).status).toBe(500);
    expect(mocks.releaseMint).toHaveBeenCalledOnce();
    expect(mocks.reserveLiveMint).toHaveBeenCalledTimes(1);
    expect(mocks.createConstrainedLiveToken).toHaveBeenCalledTimes(1);
    expect(mocks.abortLiveBillingSession).toHaveBeenCalledWith({
      liveSessionId: 'session',
      userId: actor,
    });
  });
});
