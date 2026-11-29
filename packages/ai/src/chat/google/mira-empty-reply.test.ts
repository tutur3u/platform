import { describe, expect, it } from 'vitest';
import {
  MIRA_EMPTY_REPLY_MESSAGE,
  miraEmptyReplyErrorTransform,
} from './mira-empty-reply';

type Chunk = {
  type: string;
  text?: string;
  toolName?: string;
  error?: unknown;
};

async function run(chunks: Chunk[]) {
  const transform = miraEmptyReplyErrorTransform()({
    tools: {},
    stopStream: () => {},
  } as never) as unknown as TransformStream<Chunk, Chunk>;
  const out: Chunk[] = [];
  const reader = new ReadableStream<Chunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  })
    .pipeThrough(transform)
    .getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value);
  }
}

const toolStep: Chunk[] = [
  { type: 'tool-call', toolName: 'get_my_tasks' },
  { type: 'tool-result', toolName: 'get_my_tasks' },
  { type: 'finish-step' },
];

describe('miraEmptyReplyErrorTransform', () => {
  it('adds an error before finish when a turn ends without visible text', async () => {
    const out = await run([
      ...toolStep,
      { type: 'text-delta', text: '  ' },
      { type: 'finish' },
    ]);
    expect(out.map((chunk) => chunk.type).slice(-2)).toEqual([
      'error',
      'finish',
    ]);
    expect(out.at(-2)?.error).toEqual(new Error(MIRA_EMPTY_REPLY_MESSAGE));
  });

  it.each([
    [{ type: 'text-delta', text: 'Done.' }],
    [{ type: 'tool-result', toolName: 'render_ui' }],
    [{ type: 'tool-result', toolName: 'show_workspace_artifact' }],
    [{ type: 'tool-approval-request', toolName: 'create_task' }],
    [{ type: 'abort' }],
  ])('passes a complete turn through unchanged: %o', async (reply) => {
    const chunks = [...toolStep, reply, { type: 'finish' }];
    expect(await run(chunks)).toEqual(chunks);
  });
});
