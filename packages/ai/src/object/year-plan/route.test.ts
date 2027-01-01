import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  memory: vi.fn(),
  streamText: vi.fn(),
}));

vi.mock('../../chat/google/route-auth', () => ({
  authorizeAiWorkspace: mocks.authorize,
}));

vi.mock('@ai-sdk/google-vertex/edge', () => ({ vertex: vi.fn() }));
vi.mock('ai', () => ({
  Output: { object: vi.fn() },
  streamText: mocks.streamText,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserAIWhitelistStatus: async () => ({ enabled: true }),
  withForwardedInternalApiAuth: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'user-1', email: 'user@example.com' } },
      }),
    },
  }),
}));
vi.mock('../../memory', () => ({ withAiMemory: mocks.memory }));
vi.mock('../../routing/legacy-provider', () => ({
  legacyGoogleApiKey: () => 'configured',
}));
vi.mock('../../routing/legacy-provider-policy', () => ({
  legacyAiProviderRefusal: () => null,
}));

import { POST } from './route';

function request(
  body = JSON.stringify({ goals: ['Learn'], planDuration: 3, wsId: 'ws-1' })
) {
  return new Request('http://localhost/api/ai/objects/year-plan', {
    method: 'POST',
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorize.mockResolvedValue({ ok: true, wsId: 'resolved-ws' });
});

it('plans only for members of the workspace', async () => {
  mocks.authorize.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });

  expect((await POST(request())).status).toBe(403);
  expect(mocks.authorize).toHaveBeenCalledWith(
    expect.objectContaining({ userId: 'user-1', wsId: 'ws-1' })
  );
  expect(mocks.streamText).not.toHaveBeenCalled();
});

it('uses the resolved workspace', async () => {
  mocks.streamText.mockReturnValueOnce({
    toTextStreamResponse: () => new Response('plan'),
  });

  expect((await POST(request())).status).toBe(200);
  expect(mocks.memory).toHaveBeenCalledWith(
    expect.objectContaining({ wsId: 'resolved-ws' })
  );
});

it.each([
  ['{', 400],
  ['{"wsId":"ws-1"}', 400],
  ['{"goals":["Learn"]}', 400],
  [JSON.stringify({ goals: ['x'.repeat(50_000)], wsId: 'ws-1' }), 413],
])('refuses an unusable request (%#)', async (body, status) => {
  expect((await POST(request(body))).status).toBe(status);
  expect(mocks.streamText).not.toHaveBeenCalled();
});

it('logs only safe fields when the plan fails before or during the stream', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const failure = Object.assign(new Error('PRIVATE_PROMPT'), {
    requestBodyValues: 'PRIVATE_PROMPT',
    statusCode: 503,
  });

  mocks.streamText.mockReturnValueOnce({
    toTextStreamResponse: () => new Response('plan'),
  });
  expect((await POST(request())).status).toBe(200);
  mocks.streamText.mock.calls[0]?.[0].onError({ error: failure });

  mocks.streamText.mockImplementationOnce(() => {
    throw failure;
  });
  expect((await POST(request())).status).toBe(500);

  expect(logged.mock.calls).toEqual([
    ['Year plan stream failed', { name: 'Error', status: 503 }],
    ['Error generating plan:', { name: 'Error', status: 503 }],
  ]);
  logged.mockRestore();
});
