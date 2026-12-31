import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/server', async (original) => ({
  ...(await original<object>()),
  connection: async () => undefined,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (request: Request, auth: unknown, params: unknown) => unknown) =>
    async (request: Request, context: { params: Promise<unknown> }) =>
      handler(request, { user: { id: 'actor' } }, await context.params),
}));
vi.mock('@/lib/chat/private-rpc', () => ({
  callPrivateChatRpc: mocks.rpc,
  chatRpcErrorResponse: () =>
    NextResponse.json({ message: 'forbidden' }, { status: 403 }),
  resolveChatRouteContext: async () => ({
    context: { normalizedWsId: 'workspace-1' },
    ok: true,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

import { GET } from './route';

const rows: Record<string, unknown> = {
  chat_conversations: { created_at: '2026-01-01', updated_at: '2026-01-02' },
  external_chat_observations: [
    {
      category: 'profile_context',
      occurred_at: '2026-01-03',
      payload: { displayName: 'Visitor' },
    },
  ],
  external_chat_threads: {
    conversation_id: 'conversation-1',
    created_at: '2026-01-01',
    id: 'thread-1',
    metadata: {},
    updated_at: '2026-01-02',
  },
};

const read = () =>
  (GET as unknown as (request: Request, context: unknown) => Promise<Response>)(
    new Request('https://example.test/external-context'),
    {
      params: Promise.resolve({
        conversationId: 'conversation-1',
        wsId: 'personal',
      }),
    }
  );

describe('GET visitor context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({
      schema: () => ({
        from: (table: string) => {
          const result = { data: rows[table], error: null };
          const query = {
            eq: () => query,
            limit: async () => result,
            maybeSingle: async () => result,
            order: () => query,
            select: () => query,
          };
          return query;
        },
      }),
    });
  });

  it('returns the context to people who can open the conversation', async () => {
    mocks.rpc.mockResolvedValue({ id: 'conversation-1' });

    const response = await read();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      profile: { displayName: 'Visitor' },
    });
    expect(mocks.rpc).toHaveBeenCalledWith('chat_get_conversation', {
      p_actor_user_id: 'actor',
      p_conversation_id: 'conversation-1',
      p_ws_id: 'workspace-1',
    });
  });

  it('answers 403 without reading when the conversation is refused', async () => {
    mocks.rpc.mockRejectedValue({ code: '42501' });

    expect((await read()).status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('answers 404 without reading when the conversation is unknown', async () => {
    mocks.rpc.mockResolvedValue(null);

    expect((await read()).status).toBe(404);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});
