// @vitest-environment node
import { MockLanguageModelV4 } from 'ai/test';
import {
  headersContextFromRequest,
  setHeadersContext,
} from 'vinext/shims/headers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The route streams its reply: the AI route runs after the handler has returned
// its Response, when vinext has already released the request context. This test
// keeps the real AI route, admin client and vinext `next/headers` shim.
const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE_ID = '22222222-2222-4222-8222-222222222222';
const REPLY = 'You have nothing scheduled today.';

const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  saved: [] as Record<string, unknown>[],
  model: { current: null as unknown },
}));

vi.mock('next/headers', () => import('vinext/shims/headers'));
vi.mock('@supabase/ssr', () => {
  const query = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'delete'])
      chain[name] = () => chain;
    chain.upsert = async () => ({ error: null });
    chain.maybeSingle = async () => ({
      data: { id: MESSAGE_ID },
      error: null,
    });
    chain.limit = async () => ({
      data: table === 'ai_chat_messages' ? f.saved : [],
      error: null,
    });
    // biome-ignore lint/suspicious/noThenProperty: a Supabase query is thenable.
    chain.then = (resolve: (value: unknown) => unknown) =>
      resolve({ error: null });
    return chain;
  };
  const client = () => ({
    from: query,
    schema: () => ({ from: query }),
    rpc: async () => ({ data: null, error: null }),
  });
  return { createBrowserClient: client, createServerClient: client };
});
vi.mock('@/lib/chat/private-rpc', () => ({ callPrivateChatRpc: f.rpc }));
vi.mock('@/lib/chat/realtime', () => ({
  getChatRealtimeAudience: () => ({}),
  publishChatRealtimeEvent: vi.fn(),
}));
vi.mock('@/lib/web-identity-abuse-guard', () => ({
  webAiProviderBrokerPolicy: 'legacy-env',
  resolveWebChatAiProviderBroker: () => null,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  deleteWorkspaceStorageFolderByPath: vi.fn(),
  downloadWorkspaceStorageObjectForProvider: vi.fn(),
  resolveWorkspaceStorageProvider: vi.fn(),
  uploadWorkspaceStorageFileDirect: vi.fn(),
}));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/memory', () => ({
  withAiMemory: async () => f.model.current,
}));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  PlanModelResolutionError: class extends Error {},
  resolvePlanModel: async () => ({ modelId: 'google/gemini-3.5-flash-lite' }),
}));
vi.mock('@tuturuuu/ai/chat/google/chat-model-provider', () => ({
  resolveChatGoogleModel: async () => ({ model: f.model.current }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-auth', () => ({
  authorizeAiWorkspace: async () => ({ ok: true, wsId: WS_ID }),
  isInternalTuturuuuAiUser: async () => false,
  resolveAiRouteAuth: vi.fn(),
}));
vi.mock('@tuturuuu/ai/chat/google/route-chat-resolution', () => ({
  moveTempFilesToThread: async () => null,
  resolveChatIdForUser: async () => ({ chatId: MESSAGE_ID }),
}));
vi.mock(
  '@tuturuuu/ai/chat/google/route-message-preparation',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    prepareProcessedMessages: async () => ({
      processedMessages: [{ role: 'user', content: 'Summarize my day' }],
    }),
    persistLatestUserMessage: async () => null,
  })
);
vi.mock('@tuturuuu/ai/chat/google/route-credits', () => ({
  estimateProcessedMessagesInputTokens: () => 1,
  performCreditPreflight: async () => ({
    cappedMaxOutput: 64,
    allowNativeSearch: false,
    tier: 'PRO',
  }),
  createChatReservationSettlement: () => ({ settle: vi.fn() }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-credits-settlement', () => ({
  createChatStreamCreditFinalizer: () => ({
    finalize: async () => {},
    recordStep: async () => {},
  }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-mira-runtime', () => ({
  prepareMiraRuntime: async () => ({}),
}));
vi.mock('@tuturuuu/ai/chat/google/request-persistence-lease', () => ({
  beginAiPersistenceRequest: async () => ({}),
  releaseAiPersistenceRequest: async () => {},
  createAiPersistenceFinisher:
    ({ persist }: { persist: (response: unknown) => Promise<unknown> }) =>
    (response: unknown) =>
      persist(response),
}));
vi.mock('@tuturuuu/ai/chat/google/stream-finish-persistence', () => ({
  buildAbortedStreamFinishResponse: vi.fn(),
  persistAssistantResponse: async ({
    response,
    persistenceRequestId,
  }: {
    response: { text: string };
    persistenceRequestId: string;
  }) => {
    f.saved.push({
      id: 'ai-reply',
      content: response.text,
      metadata: { requestId: persistenceRequestId },
    });
  },
}));

import { streamNativeAiConversationResponse } from './native-ai-message';

const userMessage = {
  id: MESSAGE_ID,
  conversationId: 'conversation-1',
  kind: 'user',
  content: 'Summarize my day',
  attachments: [],
  metadata: {},
  createdAt: '2026-12-07T05:41:00.000Z',
};

beforeEach(() => {
  f.saved.length = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret-key');
  f.model.current = new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] });
          controller.enqueue({ type: 'text-start', id: 'reply' });
          controller.enqueue({ type: 'text-delta', id: 'reply', delta: REPLY });
          controller.enqueue({ type: 'text-end', id: 'reply' });
          controller.enqueue({
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          });
          controller.close();
        },
      }),
    }),
  });
});

afterEach(() => {
  setHeadersContext(null);
  vi.unstubAllEnvs();
});

it('replies to a mobile message after the request context is released', async () => {
  const returned = Promise.withResolvers<void>();
  f.rpc.mockImplementation(async (name: string) => {
    // Hold the pipeline until the handler's Response has been handed back.
    await returned.promise;
    if (name === 'chat_list_messages') return [userMessage];
    if (name === 'chat_persist_ai_message_batch_idempotent')
      return {
        messages: [{ ...userMessage, id: 'assistant-1', kind: 'assistant' }],
        replayed: false,
      };
    return null;
  });
  const request = new Request(
    `https://tuturuuu.com/api/v1/workspaces/${WS_ID}/chat/conversations/conversation-1/messages`,
    {
      method: 'POST',
      headers: {
        accept: 'application/x-ndjson',
        authorization: 'Bearer mobile-access-token',
        'user-agent': 'Dart/3.14 (dart:io)',
      },
    }
  );
  setHeadersContext(headersContextFromRequest(request));

  const response = streamNativeAiConversationResponse({
    auth: { user: { id: USER_ID }, supabase: {} } as never,
    context: { normalizedWsId: WS_ID } as never,
    conversation: { id: 'conversation-1', title: 'Calendar today' } as never,
    miraMode: true,
    request: request as never,
    userMessage: userMessage as never,
    initialSettings: {
      model_id: 'google/gemini-3.5-flash-lite',
      credit_source: 'workspace',
      credit_ws_id: null,
      thinking_mode: 'fast',
      system_prompt: null,
    } as never,
  });
  // What vinext does once a route handler returns its Response.
  setHeadersContext(null);
  returned.resolve();

  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

  expect(events).toContainEqual({ type: 'assistant_delta', delta: REPLY });
  expect(events.map((event) => event.type)).not.toContain('error');
  expect(events.map((event) => event.type)).toContain('messages');
  expect(events.at(-1)).toEqual({ type: 'done' });
});
