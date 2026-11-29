import { stepCountIs, streamText, tool } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  deductAiCredits: vi.fn(),
}));

import {
  beginAiPersistenceRequest,
  createAiPersistenceFinisher,
} from './request-persistence-lease';
import { persistAssistantResponse } from './stream-finish-persistence';

const CHAT_ID = 'chat-1';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';

type StreamPart =
  Awaited<
    ReturnType<MockLanguageModelV3['doStream']>
  >['stream'] extends ReadableStream<infer Part>
    ? Part
    : never;

const usage = {
  inputTokens: { total: 900, noCache: 900, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 30, text: 10, reasoning: 20 },
};

/** Step 1 calls `no_action_needed`; step 2 answers with `reply`. */
function toolFirstModel(reply: string) {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      const first = call++ === 0;
      const parts: StreamPart[] = [
        { type: 'stream-start', warnings: [] },
        { type: 'reasoning-start', id: 'r' },
        { type: 'reasoning-delta', id: 'r', delta: 'Thinking.' },
        { type: 'reasoning-end', id: 'r' },
        ...(first
          ? ([
              {
                type: 'tool-call',
                toolCallId: 'call-1',
                toolName: 'no_action_needed',
                input: JSON.stringify({ reason: 'Greeting' }),
              },
            ] satisfies StreamPart[])
          : reply
            ? ([
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: reply },
                { type: 'text-end', id: 't' },
              ] satisfies StreamPart[])
            : []),
        {
          type: 'finish',
          finishReason: first
            ? { unified: 'tool-calls', raw: 'STOP' }
            : { unified: 'stop', raw: 'STOP' },
          usage,
        },
      ];
      return {
        stream: new ReadableStream<StreamPart>({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  });
}

/** In-memory `ai_chat_messages` rows and persistence-request lease states. */
function fakeStore() {
  const rows: Array<Record<string, unknown>> = [];
  const leases = new Map<string, 'active' | 'released' | 'completed'>();
  const rpc = vi.fn(async (name: string, args: { p_request_id: string }) => {
    const state = leases.get(args.p_request_id);
    if (name === 'ai_chat_claim_persistence_request') {
      if (state === 'active' || state === 'completed') {
        return { data: { state, retryAfterSeconds: 1 }, error: null };
      }
      leases.set(args.p_request_id, 'active');
      return { data: { state: 'claimed', retryAfterSeconds: 0 }, error: null };
    }
    leases.set(
      args.p_request_id,
      name === 'ai_chat_complete_persistence_request' ? 'completed' : 'released'
    );
    return { data: true, error: null };
  });
  const client = {
    schema: () => ({ rpc }),
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        rows.push(row);
        return {
          select: () => ({
            single: async () => ({ data: { id: `msg-${rows.length}` } }),
          }),
        };
      },
    }),
  };
  return { client, leases, rows };
}

async function sendTurn(store: ReturnType<typeof fakeStore>, reply: string) {
  const { lease, response } = await beginAiPersistenceRequest({
    chatId: CHAT_ID,
    client: store.client,
    content: 'Hi Mira',
    creatorId: 'user-1',
    requestId: REQUEST_ID,
    source: 'Mira',
  });
  if (response) return { status: response.status, settle: vi.fn() };
  const settle = vi.fn(async () => {});
  const finish = createAiPersistenceFinisher({
    client: store.client,
    lease,
    onSettled: () => {},
    persist: (finished) =>
      persistAssistantResponse({
        response: finished as never,
        sbAdmin: store.client as never,
        chatId: CHAT_ID,
        userId: 'user-1',
        model: 'google/gemini-3.6-flash',
        effectiveSource: 'Mira',
        persistenceRequestId: REQUEST_ID,
        settleCreditReservation: settle,
      }),
  });
  let finished!: Promise<void>;
  const result = streamText({
    model: toolFirstModel(reply),
    prompt: 'Hi Mira',
    tools: {
      no_action_needed: tool({
        inputSchema: z.object({ reason: z.string() }),
        execute: async () => ({ ok: true }),
      }),
    },
    stopWhen: stepCountIs(2),
    prepareStep: ({ steps }) =>
      steps.length > 0 ? { toolChoice: 'none', activeTools: [] } : undefined,
    onFinish: (event) => {
      finished = finish(event as never);
    },
  });
  await result.consumeStream();
  await finished;
  return { status: 200, settle };
}

describe('empty tool-only replies', () => {
  it('saves no row, releases the lease, and lets the same request retry for text', async () => {
    const store = fakeStore();

    const empty = await sendTurn(store, '');
    expect(store.rows).toEqual([]);
    expect(store.leases.get(REQUEST_ID)).toBe('released');
    // The provider usage of the empty turn is still settled once.
    expect(empty.settle).toHaveBeenCalledOnce();

    const retry = await sendTurn(store, 'Hi! How can I help?');
    expect(retry.status).toBe(200);
    expect(store.rows).toEqual([
      expect.objectContaining({
        role: 'ASSISTANT',
        content: 'Hi! How can I help?',
      }),
    ]);
    expect(store.leases.get(REQUEST_ID)).toBe('completed');
    expect(retry.settle).toHaveBeenCalledOnce();

    const replay = await sendTurn(store, 'Again');
    expect(replay.status).toBe(409);
    expect(store.rows).toHaveLength(1);
  });

  it('still saves a reply whose only visible part is a presenting tool result', async () => {
    const store = fakeStore();
    const saved = await persistAssistantResponse({
      response: {
        finishReason: 'tool-calls',
        text: '',
        steps: [
          {
            toolCalls: [{ toolCallId: 'ui', toolName: 'render_ui', input: {} }],
            toolResults: [
              { toolCallId: 'ui', toolName: 'render_ui', output: { ok: true } },
            ],
          },
        ],
      } as never,
      sbAdmin: store.client as never,
      chatId: CHAT_ID,
      userId: 'user-1',
      model: 'google/gemini-3.6-flash',
      effectiveSource: 'Mira',
      skipCreditDeduction: false,
      settleCreditReservation: vi.fn(async () => {}),
    });

    expect(saved).toBe(true);
    expect(store.rows).toHaveLength(1);
  });
});
