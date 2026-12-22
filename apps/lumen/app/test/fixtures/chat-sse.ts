const chunk = (choices: unknown[], usage?: unknown) =>
  `data: ${JSON.stringify({ id: 'chat', object: 'chat.completion.chunk', created: 1, model: 'model', choices, usage })}\n\n`;

export const chatDelta = (content: string, role?: string) =>
  chunk([{ index: 0, delta: { role, content }, finish_reason: null }]);

export const chatEnd = () => [
  chunk([{ index: 0, delta: {}, finish_reason: 'stop' }]),
  chunk([], { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 }),
  'data: [DONE]\n\n',
].join('');

export function chatSse(parts: string[]) {
  return new Response(parts.map((part, index) => chatDelta(part, index === 0 ? 'assistant' : undefined)).join('') + chatEnd(), {
    headers: { 'content-type': 'text/event-stream' },
  });
}
