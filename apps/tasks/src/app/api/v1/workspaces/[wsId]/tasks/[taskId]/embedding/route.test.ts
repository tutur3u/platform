import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ embed: vi.fn(), update: vi.fn() }));

vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/embeddings/metered', () => ({
  createMeteredTextEmbedding: mocks.embed,
  GEMINI_EMBEDDING_2_DIMENSIONS: 2,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: null,
    user: { id: 'user' },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { description: null, id: TASK, name: 'Task' },
              error: null,
            }),
          }),
        }),
      }),
      update: () => ({
        eq: () => ({ select: () => ({ maybeSingle: mocks.update }) }),
      }),
    }),
  }),
  createClient: async () => ({}),
}));

import { POST } from './route';

const TASK = '11111111-1111-4111-8111-111111111111';
const send = () =>
  POST(new Request('http://localhost/embedding', { method: 'POST' }), {
    params: Promise.resolve({ taskId: TASK, wsId: 'ws' }),
  });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.embed.mockReset().mockResolvedValue({ embedding: [1, 2], ok: true });
  mocks.update
    .mockReset()
    .mockResolvedValue({ data: { id: TASK }, error: null });
});

describe('task embedding answers', () => {
  it('confirms a saved embedding', async () => {
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ taskId: TASK });
  });

  it('answers a failed update with a general message', async () => {
    mocks.update.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'fixture database detail' },
    });
    const response = await send();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Error updating embedding',
    });
    expect(console.error).toHaveBeenCalledWith(
      'Error updating task embedding:',
      { code: '42501' }
    );
  });

  it('answers an unexpected failure with a general message', async () => {
    mocks.embed.mockRejectedValue(new Error('fixture provider detail'));
    const response = await send();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: 'Internal server error' });
    expect(console.error).toHaveBeenCalledWith('Error generating embedding:', {
      name: 'Error',
    });
  });
});
