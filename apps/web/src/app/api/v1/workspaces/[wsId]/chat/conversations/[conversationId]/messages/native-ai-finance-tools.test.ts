// @vitest-environment node
import { createDeleteClient } from '@tuturuuu/utils/finance/safe-delete.fixture';
import { MockLanguageModelV4 } from 'ai/test';
import {
  headersContextFromRequest,
  setHeadersContext,
} from 'vinext/shims/headers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Phone and watch chats run every turn in a temporary AI chat, which is deleted
// with its messages once the reply is saved. The finance tools have to work
// without anything from the turn before.
const WS_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const FIRST_TURN = '22222222-2222-4222-8222-222222222221';
const SECOND_TURN = '22222222-2222-4222-8222-222222222222';
const LUNCH = '33333333-3333-4333-8333-333333333331';
const COFFEE = '33333333-3333-4333-8333-333333333332';
const SENT = '33333333-3333-4333-8333-333333333333';
const RECEIVED = '33333333-3333-4333-8333-333333333334';

const f = vi.hoisted(() => ({
  chatIds: [] as string[],
  finance: null as unknown,
  model: null as unknown,
  removedChats: 0,
  rpc: vi.fn(),
  saved: [] as Record<string, unknown>[],
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: () => undefined,
}));
vi.mock('next/headers', () => import('vinext/shims/headers'));
vi.mock('@supabase/ssr', () => {
  const query = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order']) chain[name] = () => chain;
    chain.delete = () => {
      if (table === 'ai_chats') {
        f.removedChats += 1;
        f.saved.length = 0;
      }
      return chain;
    };
    chain.upsert = async () => ({ error: null });
    chain.maybeSingle = async () => ({ data: { id: 'chat' }, error: null });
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
vi.mock('@tuturuuu/ai/memory', () => ({ withAiMemory: async () => f.model }));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  PlanModelResolutionError: class extends Error {},
  resolvePlanModel: async () => ({ modelId: 'google/gemini-3.5-flash-lite' }),
}));
vi.mock('@tuturuuu/ai/chat/google/chat-model-provider', () => ({
  resolveChatGoogleModel: async () => ({ model: f.model }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-auth', () => ({
  authorizeAiWorkspace: async () => ({ ok: true, wsId: WS_ID }),
  isInternalTuturuuuAiUser: async () => false,
  resolveAiRouteAuth: vi.fn(),
}));
vi.mock('@tuturuuu/ai/chat/google/route-chat-resolution', () => ({
  moveTempFilesToThread: async () => null,
  resolveChatIdForUser: async (chatId: string) => ({ chatId }),
}));
vi.mock(
  '@tuturuuu/ai/chat/google/route-message-preparation',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    prepareProcessedMessages: async () => ({
      processedMessages: [{ role: 'user', content: 'Yes, delete it' }],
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
  createChatReservationSettlement: () => ({ settle: async () => {} }),
}));
vi.mock('@tuturuuu/ai/chat/google/route-credits-settlement', () => ({
  createChatStreamCreditFinalizer: () => ({
    finalize: async () => {},
    recordStep: async () => {},
  }),
}));
// The tools are the real ones, for the chat id the route hands over.
vi.mock('@tuturuuu/ai/chat/google/route-mira-runtime', async () => {
  const { createMiraStreamTools } =
    await import('@tuturuuu/ai/tools/mira-tools');
  return {
    prepareMiraRuntime: async (input: {
      chatId: string;
      userId: string;
      wsId: string;
    }) => {
      f.chatIds.push(input.chatId);
      return {
        miraTools: createMiraStreamTools({
          adminSupabase: f.finance,
          authorizeWorkspaceTools: async () => true,
          chatId: input.chatId,
          supabase: f.finance,
          userId: input.userId,
          wsId: input.wsId,
        } as never),
      };
    },
  };
});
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
    persistenceRequestId,
    response,
  }: {
    persistenceRequestId: string;
    response: { text: string };
  }) => {
    f.saved.push({
      id: 'ai-reply',
      content: response.text,
      metadata: { requestId: persistenceRequestId },
    });
  },
}));

import { streamNativeAiConversationResponse } from './native-ai-message';

let finance: ReturnType<typeof createDeleteClient>;

/** Selects the delete tool, calls it for this transaction, and answers. */
function deletingModel(transactionId: string) {
  const calls = [
    { input: { tools: ['delete_transaction'] }, toolName: 'select_tools' },
    { input: { transactionId }, toolName: 'delete_transaction' },
  ];
  const model: MockLanguageModelV4 = new MockLanguageModelV4({
    doStream: async () => {
      const step = model.doStreamCalls.length;
      const call = calls[step - 1];
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            if (call) {
              controller.enqueue({
                type: 'tool-call',
                toolCallId: `call-${step}`,
                toolName: call.toolName,
                input: JSON.stringify(call.input),
              });
            } else {
              controller.enqueue({ type: 'text-start', id: 'reply' });
              controller.enqueue({
                type: 'text-delta',
                id: 'reply',
                delta: 'Answer',
              });
              controller.enqueue({ type: 'text-end', id: 'reply' });
            }
            controller.enqueue({
              type: 'finish',
              finishReason: {
                unified: call ? 'tool-calls' : 'stop',
                raw: undefined,
              },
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
      };
    },
  });
  return model;
}

/** Sends one message as the phone does. Returns what the tool told the model. */
async function turn(messageId: string, transactionId: string) {
  const userMessage = {
    id: messageId,
    conversationId: 'conversation-1',
    kind: 'user',
    content: 'Yes, delete it',
    attachments: [],
    metadata: {},
    createdAt: '2026-12-25T00:00:00.000Z',
  };
  f.rpc.mockImplementation(async (name: string) => {
    if (name === 'chat_list_messages') return [userMessage];
    if (name === 'chat_persist_ai_message_batch_idempotent')
      return {
        messages: [{ ...userMessage, id: 'assistant-1', kind: 'assistant' }],
        replayed: false,
      };
    return null;
  });
  const model = deletingModel(transactionId);
  f.model = model;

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
    conversation: { id: 'conversation-1', title: 'My money' } as never,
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
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.at(-1)).toEqual({ type: 'done' });
  expect(events.some((event) => event.type === 'error')).toBe(false);
  expect(model.doStreamCalls).toHaveLength(3);
  return JSON.stringify(model.doStreamCalls[2]?.prompt.at(-1));
}

beforeEach(() => {
  f.chatIds.length = 0;
  f.removedChats = 0;
  f.saved.length = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret-key');
  finance = createDeleteClient({
    wallet_transactions: [LUNCH, COFFEE, SENT, RECEIVED].map((id) => ({
      id,
      wallet_id: id === RECEIVED ? 'bank' : 'cash',
    })),
    workspace_wallet_transfers: [
      { from_transaction_id: SENT, to_transaction_id: RECEIVED },
    ],
    workspace_wallets: [
      { id: 'cash', ws_id: WS_ID },
      { id: 'bank', ws_id: WS_ID },
    ],
  });
  f.finance = finance.client;
});

afterEach(() => {
  setHeadersContext(null);
  vi.unstubAllEnvs();
});

it('deletes an ordinary transaction in every turn', async () => {
  await expect(turn(FIRST_TURN, LUNCH)).resolves.toContain(`${LUNCH} deleted`);
  await expect(turn(SECOND_TURN, COFFEE)).resolves.toContain(
    `${COFFEE} deleted`
  );
  expect(finance.deleted).toEqual([
    `wallet_transactions:${LUNCH}`,
    `wallet_transactions:${COFFEE}`,
  ]);
  // Both turns ran in a temporary chat of their own, and both are gone.
  expect(f.chatIds).toEqual([FIRST_TURN, SECOND_TURN]);
  expect(f.removedChats).toBe(2);
});

it('leaves a transfer to Finance in every turn', async () => {
  await expect(turn(FIRST_TURN, SENT)).resolves.toContain('in Finance');
  await expect(turn(SECOND_TURN, RECEIVED)).resolves.toContain('in Finance');
  expect(finance.deleted).toEqual([]);
});
