import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ streamText: vi.fn() }));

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
vi.mock('../../memory', () => ({ withAiMemory: vi.fn() }));
vi.mock('../../routing/legacy-provider', () => ({
  legacyGoogleApiKey: () => 'configured',
}));
vi.mock('../../routing/legacy-provider-policy', () => ({
  legacyAiProviderRefusal: () => null,
}));

import { POST } from './route';

function request() {
  return new Request('http://localhost/api/ai/objects/year-plan', {
    method: 'POST',
    body: JSON.stringify({ goals: ['Learn'], planDuration: 3, wsId: 'ws-1' }),
  });
}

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
