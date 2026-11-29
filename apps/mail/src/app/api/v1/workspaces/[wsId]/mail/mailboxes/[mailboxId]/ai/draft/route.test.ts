import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  resolveModel: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  google: vi.fn(),
  gateway: vi.fn(),
  generate: vi.fn(),
}));

vi.mock('@ai-sdk/google', () => ({ google: mocks.google }));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  resolvePlanModel: mocks.resolveModel,
}));
vi.mock('@tuturuuu/ai/credits/nested-budget', () => ({
  reserveNestedModelBudget: mocks.reserve,
}));
vi.mock('@tuturuuu/ai/memory', () => ({
  withAiMemory: ({ model }: { model: unknown }) => model,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('ai', () => ({
  gateway: mocks.gateway,
  generateObject: mocks.generate,
}));
vi.mock('@/lib/mail/repository', () => ({
  getMailThread: vi.fn(),
  requireMailboxAccess: async () => ({
    mailbox: { displayName: 'Sender', address: 'sender@example.test' },
  }),
}));
vi.mock('@/lib/mail/route-utils', () => ({
  parseJsonBody: async () => ({
    ok: true,
    data: { mode: 'draft', instructions: 'Summarize' },
  }),
  withMailContext: (
    _request: unknown,
    _workspace: unknown,
    callback: (ctx: unknown) => unknown
  ) => callback({ normalizedWsId: 'workspace', user: { id: 'actor' } }),
}));

it.each([
  ['google/gemini-3.5-flash-lite', 'google', 'gemini-3.5-flash-lite'],
  ['openai/gpt-5.4-mini', 'gateway', 'openai/gpt-5.4-mini'],
] as const)(
  'reserves and dispatches plan model %s',
  async (modelId, provider, providerId) => {
    vi.resetAllMocks();
    mocks.resolveModel.mockResolvedValue({ modelId });
    mocks.google.mockReturnValue('google-model');
    mocks.gateway.mockReturnValue('gateway-model');
    mocks.reserve.mockResolvedValue({
      ok: true,
      perAttemptMaxOutputTokens: 512,
      settle: mocks.settle,
    });
    mocks.generate.mockResolvedValue({
      object: { subject: 'Test', content: 'Draft' },
      usage: {},
    });

    const response = await POST(new NextRequest('https://mail.example.test'), {
      params: Promise.resolve({ wsId: 'workspace', mailboxId: 'mailbox' }),
    });

    expect(response.status).toBe(200);
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ modelId, wsId: 'workspace' })
    );
    expect(mocks[provider]).toHaveBeenCalledExactlyOnceWith(providerId);
    const otherProvider = provider === 'google' ? mocks.gateway : mocks.google;
    expect(otherProvider).not.toHaveBeenCalled();
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        model: `${provider}-model`,
        maxOutputTokens: 512,
      })
    );
    expect(mocks.settle).toHaveBeenCalledOnce();
  }
);
