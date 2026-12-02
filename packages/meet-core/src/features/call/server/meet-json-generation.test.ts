import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  answer: vi.fn(),
  upstream: vi.fn(),
  model: { id: 'google/gemini-3.1-flash-lite' },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: f.answer }));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../live-assistant/server/meet-ai-model-choice', () => ({
  meetAiModelCandidates: async () => [f.model],
}));
vi.mock('../../live-assistant/server/meet-ai-settings', () => ({
  resolveRoomAiPayer: async () => ({
    workspaceId: 'ws',
    sourceKind: 'platform',
    revalidate: async () => undefined,
  }),
}));
vi.mock('./chat-model', () => ({ getMeetChatModel: async () => f.model }));
vi.mock('./meet-chat-attempt', () => ({
  runMeetChatAttempt: (_input: unknown, generate: (cap: number) => unknown) =>
    generate(1024),
}));
vi.mock('./chat-billing', () => ({
  withObservedUsage: (error: object, observed: unknown) =>
    Object.assign(error, { observed }),
}));
vi.mock('../../live-assistant/server/meet-ai-provider-failure', () => ({
  meetProviderFailure: () => new Error('provider failure'),
}));
vi.mock('../../live-assistant/server/meet-ai-routing', () => ({
  trackMeetProviderRequest: (fetch: typeof globalThis.fetch) => ({
    fetch,
    signal: new AbortController().signal,
    beforeOutput: () => true,
    dispatchUncertain: () => false,
  }),
  executeMeetAiCandidates: async (
    models: unknown[],
    _input: unknown,
    attempt: (input: unknown) => Promise<unknown>
  ) => ({
    result: await attempt({
      model: models[0],
      credential: { providerOptions: { apiKey: 'key', fetch: f.upstream } },
      requestId: 'request',
    }),
  }),
}));

import { generateMeetJson } from './meet-json-generation';

const actor = { userId: 'user', meeting: { id: 'meeting', ws_id: 'ws' } };
const input = {
  prompt: 'Analyze',
  title: 'Assessment analysis',
  task: 'chat' as const,
  outputBudget: 4096,
  checkConsent: async () => undefined,
};
const providerOf = () => {
  const options = f.answer.mock.calls[0]?.[5] as
    | { provider: Record<string, unknown> }
    | undefined;
  if (!options) throw new Error('answerMeetChat was not called');
  return options.provider;
};

beforeEach(() => {
  vi.resetAllMocks();
  f.answer.mockResolvedValue({ text: '{}' });
});

describe('generateMeetJson provider guard', () => {
  it('sends through the credential fetch when no guard is given', async () => {
    await generateMeetJson(actor, input);
    expect(providerOf().fetch).toBe(f.upstream);
  });

  it('wraps the attempt fetch in the guard', async () => {
    const guarded = vi.fn();
    const guard = vi.fn(() => ({
      fetch: guarded as unknown as typeof fetch,
      signal: new AbortController().signal,
      withdrawn: () => undefined,
      observed: () => null,
    }));
    await generateMeetJson(actor, { ...input, guardProvider: guard });
    expect(guard).toHaveBeenCalledWith(f.upstream, f.model, false);
    expect(providerOf().fetch).toBe(guarded);
    expect(providerOf().signal).toBeInstanceOf(AbortSignal);
  });

  it('throws the guard refusal with the usage it observed', async () => {
    const refusal = Object.assign(new Error('consent changed'), {
      status: 409,
    });
    const observed = { costUsd: 0.01 };
    f.answer.mockRejectedValue(new Error('fetch refused'));
    await expect(
      generateMeetJson(actor, {
        ...input,
        guardProvider: () => ({
          fetch: f.upstream,
          signal: new AbortController().signal,
          withdrawn: () => refusal,
          observed: () => observed as never,
        }),
      })
    ).rejects.toMatchObject({ status: 409, observed });
  });

  it('reports a provider failure when the guard did not refuse', async () => {
    f.answer.mockRejectedValue(new Error('upstream'));
    await expect(generateMeetJson(actor, input)).rejects.toThrow(
      'provider failure'
    );
  });
});
