import { inspect } from 'node:util';
import { MockLanguageModelV4 } from 'ai/test';
import { expect, vi } from 'vitest';

export async function failingProviderStream(prompt: string) {
  const { APICallError, streamText } =
    await vi.importActual<typeof import('ai')>('ai');
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] });
          controller.enqueue({ type: 'text-start', id: 'reply' });
          controller.enqueue({
            type: 'text-delta',
            id: 'reply',
            delta: 'Partial reply',
          });
          controller.enqueue({
            type: 'error',
            error: new APICallError({
              message: 'Synthetic provider stream failure',
              url: 'https://provider.example.test',
              requestBodyValues: {},
              responseBody: JSON.stringify({ rejectedPrompt: prompt }),
            }),
          });
          controller.close();
        },
      }),
    }),
  });
  return { model, streamText };
}

export function captureConsole() {
  const spies = (Object.keys(console) as (keyof Console)[])
    .filter(
      (method) => method !== 'Console' && typeof console[method] === 'function'
    )
    .map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
  return {
    expectNoPrompt(prompt: string) {
      const calls = spies.flatMap((spy) => spy.mock.calls);
      expect(
        inspect(calls, { depth: null, customInspect: false })
      ).not.toContain(prompt);
    },
    [Symbol.dispose]() {
      for (const spy of spies) spy.mockRestore();
    },
  };
}
