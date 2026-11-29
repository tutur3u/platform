import { MAX_PAYLOAD_SIZE } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  creditPreflight: vi.fn(),
  ensureThread: vi.fn(),
  membership: vi.fn(),
  resolvePlanModel: vi.fn(),
  session: vi.fn(),
  streamText: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.session,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/abuse-protection')
  >()),
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => 'unknown',
  isIPBlocked: async () => null,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@tuturuuu/utils/ai-temp-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/utils/ai-temp-auth')>()),
  validateAiTempAuthRequest: async () => ({ status: 'absent' }),
}));
vi.mock('@/lib/abuse-risk', () => ({
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: () => ({ config: {} }),
  recordResponseAbuseSignal: vi.fn(),
  resolveWebAbuseDecision: async () => ({ reasons: [], tier: 'normal' }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({})),
  createClient: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(async () => ({})),
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@tuturuuu/mind-core', () => ({
  applyMindAiPatch: vi.fn(),
  createMindAiPatch: vi.fn(),
  ensureMindAiThread: mocks.ensureThread,
  getMindBoardSnapshot: vi.fn(),
  listMindBoards: vi.fn(async () => []),
  persistMindAiMessage: vi.fn(),
  searchMindNodes: vi.fn(),
}));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/chat/google/route-credits', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/ai/chat/google/route-credits')
  >()),
  performCreditPreflight: mocks.creditPreflight,
}));
vi.mock('@tuturuuu/ai/chat/google/route-message-preparation', () => ({
  prepareProcessedMessages: async () => ({ processedMessages: [] }),
}));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/ai/credits/resolve-plan-model')
  >()),
  resolvePlanModel: mocks.resolvePlanModel,
}));
vi.mock('@tuturuuu/ai/memory', () => ({
  withAiMemory: ({ model }: { model: unknown }) => model,
}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: mocks.streamText,
}));

const model = 'google/gemini-3.5-flash-lite';
const wsId = 'c8777db6-106e-4027-b59b-a93dec97e9c0';
const user = { id: 'user-1' };

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('https://tuturuuu.com/api/ai/mind', {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  );
}

describe('Web Mind AI route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue({ user, authError: null });
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.ensureThread.mockResolvedValue('thread-1');
    mocks.resolvePlanModel.mockResolvedValue({ modelId: model });
    mocks.creditPreflight.mockResolvedValue({ cappedMaxOutput: 512 });
    mocks.streamText.mockReturnValue({
      toUIMessageStreamResponse: () =>
        new Response('stream ready', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    });
  });

  it('returns 401 before checking access for an anonymous request', async () => {
    mocks.session.mockResolvedValue({ user: null, authError: null });
    expect((await post({ wsId })).status).toBe(401);
    expect(mocks.membership).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('returns 403 before billing or dispatch for a non-member', async () => {
    mocks.membership.mockResolvedValue({ ok: false });
    expect((await post({ wsId })).status).toBe(403);
    expect(mocks.membership).toHaveBeenCalledWith(
      expect.objectContaining({ requiredType: 'MEMBER', userId: user.id, wsId })
    );
    expect(mocks.creditPreflight).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid Mind payload', async () => {
    expect((await post({ wsId, boardId: 'invalid' })).status).toBe(400);
    expect(mocks.membership).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('bounds actual request bytes when Content-Length is absent', async () => {
    expect(
      (await post({ wsId, oversized: 'x'.repeat(MAX_PAYLOAD_SIZE) })).status
    ).toBe(413);
    expect(mocks.membership).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('returns the shared credit refusal without dispatching to the model', async () => {
    mocks.creditPreflight.mockResolvedValue({
      error: Response.json({ code: 'INSUFFICIENT_CREDITS' }, { status: 402 }),
    });
    const response = await post({ wsId });

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      code: 'INSUFFICIENT_CREDITS',
    });
    expect(mocks.creditPreflight).toHaveBeenCalledWith(
      expect.objectContaining({ model, userId: user.id, wsId })
    );
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('streams the shared response using the default model and credit cap', async () => {
    const response = await post({ wsId });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    await expect(response.text()).resolves.toBe('stream ready');
    expect(mocks.resolvePlanModel).toHaveBeenCalledWith({
      capability: 'language',
      requestedModel: undefined,
      wsId,
    });
    expect(mocks.streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        maxOutputTokens: 512,
        reasoning: 'minimal',
        providerOptions: {
          google: { thinkingConfig: { includeThoughts: false } },
        },
      })
    );
  });
});
