// @vitest-environment node
import { stepCountIs, streamText, tool } from 'ai';
import { beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import {
  defaultsByTier,
  toolFirstModel,
} from '../../../../../../../../../../../../packages/ai/test-fixtures/tool-first';
import {
  assistantAiRow,
  assistantMessage,
  conversation,
  createRequest,
  mocks,
  resetMessageRouteMocks,
  userMessage,
} from './route.test.harness';

const reply = 'Focus on the saved task.';
const parts = [
  {
    type: 'dynamic-tool',
    toolName: 'get_my_tasks',
    state: 'output-available',
    output: { title: 'Saved task' },
  },
];

beforeEach(resetMessageRouteMocks);

function useStreamingModel(modelId: string, text: string) {
  const model = toolFirstModel({ modelId, toolName: 'get_my_tasks', text });
  mocks.createAiChatPost.mockReturnValue(async (request: Request) => {
    mocks.aiRouteBodies.push(await request.json());
    return streamText({
      model,
      prompt: 'Read my tasks.',
      stopWhen: stepCountIs(2),
      tools: {
        get_my_tasks: tool({
          inputSchema: z.object({}),
          execute: async () => ({ title: 'Saved task' }),
        }),
      },
      onFinish: (result) => {
        assistantAiRow.content = result.text;
        assistantAiRow.metadata = {
          requestId: userMessage.id,
          ai: { parts },
        } as typeof assistantAiRow.metadata;
      },
    }).toUIMessageStreamResponse();
  });
  return model;
}

async function post(stream = true) {
  const { POST } = await import('./route');
  const request = createRequest({ miraMode: true });
  if (stream) request.headers.set('accept', 'application/x-ndjson');
  return POST(request as never, {
    params: Promise.resolve({
      wsId: conversation.wsId,
      conversationId: conversation.id,
    }),
  });
}

async function readEvents(response: Response) {
  expect(response.status).toBe(201);
  return (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

function useNativeConversation() {
  mocks.callPrivateChatRpc.mockImplementation(async (name, args) => {
    if (name === 'chat_send_user_message_idempotent')
      return { message: userMessage, replayed: false };
    if (name === 'chat_get_conversation') return conversation;
    if (name === 'chat_list_messages') return [userMessage];
    if (name === 'chat_persist_ai_message_batch_idempotent') {
      const [stored] = args.p_messages;
      return {
        messages: [{ ...assistantMessage, ...stored }],
        replayed: false,
      };
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
}

it.each(defaultsByTier)(
  '$tier $modelId: delivers post-tool text and an authoritative receipt to Flutter',
  async ({ modelId }) => {
    useNativeConversation();
    const model = useStreamingModel(modelId, reply);
    const events = await readEvents(await post());

    expect(model.doStreamCalls).toHaveLength(2);
    expect(events).toContainEqual({ type: 'assistant_delta', delta: reply });
    expect(events).toContainEqual({
      type: 'messages',
      messages: [
        expect.objectContaining({ kind: 'assistant', content: reply }),
      ],
    });
    expect(events.some((event) => event.type === 'error')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(mocks.aiRouteBodies).toEqual([
      expect.objectContaining({ isMiraMode: true }),
    ]);
  }
);

it('returns the native saved fallback when the tool succeeds and synthesis is empty', async () => {
  useNativeConversation();
  const model = useStreamingModel(defaultsByTier[0]!.modelId, '');
  const events = await readEvents(await post());

  expect(model.doStreamCalls).toHaveLength(2);
  expect(events).toContainEqual({
    type: 'messages',
    messages: [
      expect.objectContaining({
        kind: 'assistant',
        content: 'Assistant completed the requested action.',
      }),
    ],
  });
  expect(events.at(-1)).toEqual({ type: 'done' });
});
