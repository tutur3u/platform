import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tool-types';
import { executeGoogleSearch } from './search';

// Stream tool calls run after the route has returned its Response. In that
// phase `cookies()` throws, so any cookie-bound client creation fails the
// search. These mocks reproduce that: only cookie-free clients can be built.
const COOKIES_OUTSIDE_SCOPE =
  '`cookies()` can only be called from a Server Component, Route Handler or Server Action.';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  generate: vi.fn(),
  reserveNestedModelBudget: vi.fn(),
  settle: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: () => {
    throw new Error(COOKIES_OUTSIDE_SCOPE);
  },
  headers: () => {
    throw new Error(COOKIES_OUTSIDE_SCOPE);
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('ai', () => ({
  generateText: mocks.generate,
  stepCountIs: vi.fn(),
}));
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(
    vi.fn(() => ({})),
    { tools: { googleSearch: () => ({}) } }
  ),
}));
vi.mock('../../credits/nested-budget', () => ({
  reserveNestedModelBudget: mocks.reserveNestedModelBudget,
}));

const BILLING_WS_ID = '00000000-0000-4000-8000-000000000001';
const SEARCH_MODEL = 'google/gemini-3.5-flash-lite';

function tableResult(table: string) {
  if (table === 'ai_credit_plan_allocations')
    return {
      data: {
        allowed_models: [SEARCH_MODEL],
        default_image_model: 'google/imagen-4.0-generate-001',
        default_language_model: SEARCH_MODEL,
        id: 'alloc-pro',
        tier: 'PRO',
      },
      error: null,
    };
  if (table === 'ai_gateway_models')
    return {
      data: [{ id: SEARCH_MODEL, is_enabled: true, type: 'language' }],
      error: null,
    };
  return { data: null, error: null };
}

function createFakeAdminClient() {
  const from = (table: string) => {
    const result = tableResult(table);
    const builder: Record<string, unknown> = {
      eq: () => builder,
      in: () => builder,
      maybeSingle: async () => result,
      select: () => builder,
      then: (
        resolve: (value: typeof result) => unknown,
        reject: (error: unknown) => unknown
      ) => Promise.resolve(result).then(resolve, reject),
    };
    return builder;
  };
  const rpc = vi.fn(async (fn: string) =>
    fn === '_resolve_workspace_tier'
      ? { data: 'PRO', error: null }
      : { data: null, error: null }
  );
  return { from, rpc, schema: () => ({ from, rpc }) };
}

const throwCookiesOutsideScope = () => {
  throw new Error(COOKIES_OUTSIDE_SCOPE);
};

const groundedResult = {
  text: 'The match ended 2-1.',
  sources: [
    {
      sourceId: 'src-1',
      title: 'Match report',
      url: 'https://example.com/match-report',
    },
    { url: 'https://example.com/live-blog' },
    { irrelevant: true },
    null,
  ],
  steps: [{ toolResults: [{ toolName: 'server:GOOGLE_SEARCH_WEB' }] }],
  totalUsage: { inputTokens: 30, outputTokens: 20 },
};

const baseCtx = {
  creditWsId: BILLING_WS_ID,
  userId: 'user-1',
  wsId: BILLING_WS_ID,
} as MiraToolContext;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockImplementation(throwCookiesOutsideScope);
  mocks.createAdminClient.mockImplementation(
    (options?: { noCookie?: boolean }) =>
      options?.noCookie ? createFakeAdminClient() : throwCookiesOutsideScope()
  );
  mocks.settle.mockResolvedValue(undefined);
  mocks.reserveNestedModelBudget.mockResolvedValue({
    ok: true,
    heldCredits: 20,
    perAttemptMaxOutputTokens: 512,
    release: vi.fn(),
    reservationId: 'search-res-1',
    settle: mocks.settle,
  });
  mocks.generate.mockResolvedValue(groundedResult);
});

describe('executeGoogleSearch outside the request scope', () => {
  it('uses the admin client resolved at request start and never builds one', async () => {
    const adminSupabase = createFakeAdminClient();

    const result = await executeGoogleSearch(
      { query: 'Who won the match last night?' },
      {
        ...baseCtx,
        adminSupabase: adminSupabase as unknown as MiraToolContext['supabase'],
      }
    );

    expect(result).toMatchObject({ ok: true });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(adminSupabase.rpc).toHaveBeenCalledWith('_resolve_workspace_tier', {
      p_ws_id: BILLING_WS_ID,
    });
    expect(mocks.reserveNestedModelBudget).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: SEARCH_MODEL, sbAdmin: adminSupabase })
    );
    expect(mocks.settle).toHaveBeenCalledWith({
      inputTokens: 30,
      outputTokens: 20,
      reasoningTokens: 0,
      searchCount: 1,
    });
  });

  it('falls back only to a cookie-free admin client when none is injected', async () => {
    const result = await executeGoogleSearch(
      { query: 'Who won the match last night?' },
      baseCtx
    );

    expect(result).toMatchObject({ ok: true });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).toHaveBeenCalled();
    for (const [options] of mocks.createAdminClient.mock.calls)
      expect(options).toEqual({ noCookie: true });
  });

  it('emits the grounded sources for the source cards', async () => {
    const result = await executeGoogleSearch(
      { query: 'Who won the match last night?' },
      {
        ...baseCtx,
        adminSupabase:
          createFakeAdminClient() as unknown as MiraToolContext['supabase'],
      }
    );

    expect(result).toEqual({
      ok: true,
      query: 'Who won the match last night?',
      answer: 'The match ended 2-1.',
      sources: [
        {
          sourceId: 'src-1',
          title: 'Match report',
          url: 'https://example.com/match-report',
        },
        {
          sourceId: undefined,
          title: undefined,
          url: 'https://example.com/live-blog',
        },
      ],
      sourceCount: 2,
    });
  });
});
