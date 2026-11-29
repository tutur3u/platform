// @vitest-environment node
import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateOfficeSuggestion } from './generate-office-suggestion';

const { preflight, settle, release, selectModel, provider } = vi.hoisted(
  () => ({
    preflight: vi.fn(),
    settle: vi.fn(),
    release: vi.fn(),
    selectModel: vi.fn(),
    provider: vi.fn(),
  })
);

vi.mock('server-only', () => ({}));
vi.mock('@ai-sdk/google', () => ({ google: provider }));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  resolvePlanModel: selectModel,
}));
vi.mock('@tuturuuu/ai/chat/google/route-credits', () => ({
  performCreditPreflight: preflight,
  createChatReservationSettlement: () => ({ settle, release }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));

const modelId = 'google/gemini-3.1-flash-lite';
const wsId = 'workspace';
const actorId = 'actor';

function modelWith(candidates: unknown) {
  const generate = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: JSON.stringify({ candidates }) }],
    finishReason: { unified: 'stop' as const, raw: undefined },
    usage: {
      inputTokens: { total: 42, noCache: 42, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 24, text: 24, reasoning: 0 },
    },
    warnings: [],
  }));
  provider.mockReturnValue(new MockLanguageModelV4({ doGenerate: generate }));
  return generate;
}

function request(signal = new AbortController().signal) {
  return generateOfficeSuggestion({
    wsId,
    actorId,
    signal,
    request: { kind: 'sheets_formula', input: { prompt: 'Sum A1:A5' } },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  selectModel.mockResolvedValue({ modelId });
  preflight.mockResolvedValue({
    cappedMaxOutput: 256,
    reservationId: 'hold',
    reservedCredits: 10,
  });
});

describe('Office assist credit admission', () => {
  it('enforces the admitted model and output cap and settles usage', async () => {
    const generate = modelWith([
      { source: '=SUM(A1:A5)', explanation: 'Adds A1 through A5.' },
    ]);
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      kind: 'sheets_formula',
      applied: false,
      candidates: [{ source: '=SUM(A1:A5)' }],
    });
    expect(provider).toHaveBeenCalledWith('gemini-3.1-flash-lite');
    expect(preflight).toHaveBeenCalledWith(
      expect.objectContaining({
        model: modelId,
        wsId,
        userId: actorId,
        reserveCredits: true,
      })
    );
    expect(generate).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ maxOutputTokens: 256 })
    );
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      inputTokens: 42,
      outputTokens: 24,
      reasoningTokens: 0,
      searchCount: 0,
    });
  });

  it('settles usage even when the formula policy rejects the result', async () => {
    modelWith([{ source: '=SUM(A:A)', explanation: 'Adds column A.' }]);
    const response = await request();
    expect(response.status).toBe(502);
    expect(settle).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    'releases the hold after a provider failure (aborted: %s)',
    async (abort) => {
      const controller = new AbortController();
      const generate = modelWith([]);
      generate.mockImplementationOnce(async () => {
        if (abort) controller.abort();
        throw new Error('Test provider failure');
      });
      expect((await request(controller.signal)).status).toBe(abort ? 499 : 502);
      expect(release).toHaveBeenCalledOnce();
      expect(settle).not.toHaveBeenCalled();
    }
  );

  it('does not call the provider when credits are denied or unreserved', async () => {
    const generate = modelWith([]);
    preflight.mockResolvedValueOnce({
      error: Response.json({ code: 'CREDITS_EXHAUSTED' }, { status: 403 }),
    });
    expect((await request()).status).toBe(403);
    preflight.mockResolvedValueOnce({
      cappedMaxOutput: 256,
      reservedCredits: 10,
    });
    expect((await request()).status).toBe(503);
    expect(generate).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });
});
