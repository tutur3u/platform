// @vitest-environment node
import { MockLanguageModelV4 } from 'ai/test';
import {
  headersContextFromRequest,
  setHeadersContext,
} from 'vinext/shims/headers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// A Worker keeps running only the work registered with `waitUntil` once the
// client disconnects. This test models that: `after()` registers work only
// inside the handler's request scope (as vinext does), the client cancels the
// stream mid-reply, and the assertions run once the registered work settles.
const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE_ID = '22222222-2222-4222-8222-222222222222';
const FIRST = 'You have two meetings today';
const REST = ', both after lunch.';

const f = vi.hoisted(() => ({
  inScope: false,
  waitUntil: [] as Promise<unknown>[],
  rpc: vi.fn(),
  saved: [] as Record<string, unknown>[],
  nativeRows: [] as unknown[],
  completed: [] as string[],
  settle: vi.fn(),
  finalize: vi.fn(),
  model: { current: null as unknown },
  release: null as null | (() => void),
}));

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: (task: Promise<unknown>) => {
    if (!f.inScope)
      throw new Error('`after()` was called outside a request scope');
    f.waitUntil.push(Promise.resolve(task).catch(() => undefined));
  },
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
    reservationId: 'hold-1',
  }),
  createChatReservationSettlement: () => ({ settle: f.settle }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-credits-settlement', () => ({
  createChatStreamCreditFinalizer: () => ({
    finalize: f.finalize,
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
    settleCreditReservation,
  }: {
    response: { text: string };
    persistenceRequestId: string;
    settleCreditReservation: (usage: unknown) => Promise<unknown>;
  }) => {
    await tick();
    f.saved.push({
      id: 'ai-reply',
      content: response.text,
      metadata: { requestId: persistenceRequestId },
    });
    await settleCreditReservation({ outputTokens: 2 });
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
  f.inScope = false;
  f.waitUntil.length = 0;
  f.saved.length = 0;
  f.nativeRows.length = 0;
  f.completed.length = 0;
  f.settle.mockReset().mockImplementation(async () => {
    await tick();
    f.completed.push('settle');
  });
  // The fake runtime cannot stop unregistered work, so this relies on timing:
  // finalization must outlast the rest of the turn (here 100 ms against a few
  // 5 ms steps). Only then does a missing registration leave it unfinished
  // when the registered work has settled.
  f.finalize.mockReset().mockImplementation(async () => {
    await tick(100);
    f.completed.push('finalize');
  });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret-key');
  const released = Promise.withResolvers<void>();
  f.release = released.resolve;
  f.model.current = new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        async start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] });
          controller.enqueue({ type: 'text-start', id: 'reply' });
          controller.enqueue({ type: 'text-delta', id: 'reply', delta: FIRST });
          // The client disconnects here, mid-reply.
          await released.promise;
          controller.enqueue({ type: 'text-delta', id: 'reply', delta: REST });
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
              outputTokens: { total: 2, text: 2, reasoning: 0 },
            },
          });
          controller.close();
        },
      }),
    }),
  });
  f.rpc.mockImplementation(async (name: string, args: unknown) => {
    if (name === 'chat_list_messages') return [userMessage];
    if (name === 'chat_persist_ai_message_batch_idempotent') {
      await tick();
      f.nativeRows.push(args);
      return {
        messages: [{ ...userMessage, id: 'assistant-1', kind: 'assistant' }],
        replayed: false,
      };
    }
    return null;
  });
});

afterEach(() => {
  setHeadersContext(null);
  vi.unstubAllEnvs();
});

/** What the Worker runtime keeps alive after the response is gone. */
async function settleRegisteredWork() {
  let seen = -1;
  while (seen !== f.waitUntil.length) {
    seen = f.waitUntil.length;
    await Promise.all(f.waitUntil);
  }
}

it('settles the hold and saves the reply when the client disconnects mid-reply', async () => {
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
  f.inScope = true;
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
  // The handler has returned its Response: the request scope is released.
  f.inScope = false;
  setHeadersContext(null);

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes('"assistant_delta"')) {
    const { value, done } = await reader.read();
    if (done) throw new Error('Stream ended before the first reply delta.');
    received += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  f.release?.();

  await settleRegisteredWork();

  expect(f.saved).toEqual([
    expect.objectContaining({ content: `${FIRST}${REST}` }),
  ]);
  expect(f.settle).toHaveBeenCalledTimes(1);
  expect(f.finalize).toHaveBeenCalledTimes(1);
  expect(f.completed.toSorted()).toEqual(['finalize', 'settle']);
  expect(f.nativeRows).toHaveLength(1);
  expect(f.nativeRows[0]).toMatchObject({
    p_request_id: MESSAGE_ID,
    p_messages: [{ content: `${FIRST}${REST}` }],
  });
});
