import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  embed: vi.fn(),
  tasks: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/embeddings/metered', () => ({
  createMeteredTextEmbedding: mocks.embed,
  GEMINI_EMBEDDING_2_DIMENSIONS: 2,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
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
        is: () => ({ is: () => ({ eq: () => ({ limit: mocks.tasks }) }) }),
      }),
      update: () => ({ eq: mocks.update }),
    }),
  }),
  createClient: async () => ({}),
}));

import { POST } from './route';

const send = () =>
  POST(new Request('http://localhost/generate', { method: 'POST' }), {
    params: Promise.resolve({ wsId: 'ws' }),
  });
const databaseError = { code: '42501', message: 'fixture database detail' };

beforeEach(() => {
  vi.spyOn(console, 'error')
    .mockReset()
    .mockImplementation(() => {});
  mocks.embed.mockReset().mockResolvedValue({ embedding: [1, 2], ok: true });
  mocks.tasks.mockReset().mockResolvedValue({
    data: [{ description: null, id: 'task', name: 'Task' }],
    error: null,
  });
  mocks.update.mockReset().mockResolvedValue({ error: null });
});

describe('batch embedding answers', () => {
  it('counts saved embeddings', async () => {
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ errors: [], success: 1 });
  });

  it('answers a failed task lookup with a general message', async () => {
    mocks.tasks.mockResolvedValue({ data: null, error: databaseError });
    const response = await send();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Failed to fetch tasks',
    });
    expect(console.error).toHaveBeenCalledWith(
      'Error fetching tasks:',
      databaseError
    );
  });

  it('reports a failed save per task with a general message', async () => {
    mocks.update.mockResolvedValue({ error: databaseError });
    expect(await (await send()).json()).toMatchObject({
      errors: [{ error: 'Failed to save embedding', taskId: 'task' }],
      failed: 1,
    });
    expect(console.error).toHaveBeenCalledWith('Error saving task embedding:', {
      ...databaseError,
      taskId: 'task',
    });
  });

  it('reports a failed generation per task with a general message', async () => {
    mocks.embed.mockRejectedValue(new Error('fixture provider detail'));
    expect(await (await send()).json()).toMatchObject({
      errors: [{ error: 'Failed to generate embedding', taskId: 'task' }],
      failed: 1,
    });
    expect(console.error).toHaveBeenCalledWith(
      'Error generating task embedding:',
      { name: 'Error', taskId: 'task' }
    );
  });

  it('answers an unexpected failure with a general message', async () => {
    mocks.tasks.mockRejectedValue(new Error('fixture unexpected detail'));
    const response = await send();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: 'Internal server error' });
  });
});
