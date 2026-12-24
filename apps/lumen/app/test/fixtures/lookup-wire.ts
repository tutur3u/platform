import { WIRE } from './answer-wire';

export interface Call { name: string; input: Record<string, unknown> }

/** How each provider writes that its model wants a tool, whole or as a stream, and how it sends the result back in the next request. */
export const CALLS: Record<string, (calls: readonly Call[], round: number) => unknown[]> = {
  openai: (calls, round) => [
    { type: 'response.created', response: { id: `r${round}`, created_at: 1, model: 'gpt-6-luna' } },
    // Its thinking has a name on OpenAI's side only, where nothing was kept.
    { type: 'response.output_item.added', output_index: 99, item: { type: 'reasoning', id: `rs${round}`, summary: [] } },
    { type: 'response.output_item.done', output_index: 99, item: { type: 'reasoning', id: `rs${round}`, summary: [] } },
    ...calls.flatMap(({ name, input }, at) => {
      const item = { type: 'function_call', id: `fc${round}${at}`, call_id: `call${round}${at}`, name, arguments: JSON.stringify(input), status: 'completed' };
      return [
        { type: 'response.output_item.added', output_index: at, item: { ...item, arguments: '', status: 'in_progress' } },
        { type: 'response.function_call_arguments.delta', item_id: item.id, output_index: at, delta: item.arguments },
        { type: 'response.output_item.done', output_index: at, item },
      ];
    }),
    { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 5 } } },
  ],
  anthropic: (calls, round) => [
    { type: 'message_start', message: { id: `m${round}`, model: 'claude-haiku-5-5', role: 'assistant', usage: { input_tokens: 10, output_tokens: 1 } } },
    ...calls.flatMap(({ name, input }, at) => [
      { type: 'content_block_start', index: at, content_block: { type: 'tool_use', id: `call${round}${at}`, name, input: {} } },
      { type: 'content_block_delta', index: at, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
      { type: 'content_block_stop', index: at },
    ]),
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ],
  google: (calls, round) => [
    { candidates: [{ content: { role: 'model', parts: calls.map(({ name, input }, at) => ({ functionCall: { name, args: input }, thoughtSignature: `signed${round}${at}` })) }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } },
  ],
  'tuturuuu-ai': (calls, round) => {
    const chunk = (delta: object, finish_reason: string | null) => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] });
    return [
      ...calls.map(({ name, input }, index) => chunk({ role: 'assistant', tool_calls: [{ index, id: `call${round}${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, null)),
      chunk({}, 'tool_calls'),
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
    ];
  },
};

const stream = (events: readonly unknown[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
export const asks = (provider: string, calls: readonly Call[], round: number, before = '') => {
  const events = CALLS[provider]!(calls, round);
  // Words in front of the call, in the places where each provider puts them.
  if (before && provider !== 'google' && provider !== 'tuturuuu-ai') throw new Error('Only for providers whose words need no block of their own.');
  return stream([...(before ? [WIRE[provider]!.text(before)] : []), ...events]);
};
export const says = (provider: string, text: string) => { const { start, text: part, end } = WIRE[provider]!; return stream([...start, part(text), ...end]); };

/** Everything a request says, whatever its provider calls it. */
export const spoken = (body: Record<string, unknown>) => JSON.stringify(body);
/** The texts of the results that went back, in order. */
export function results(body: Record<string, unknown>): string[] {
  const found: string[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const item = value as Record<string, unknown>;
    if (item.type === 'function_call_output') found.push(String(item.output));
    else if (item.type === 'tool_result') found.push(typeof item.content === 'string' ? item.content : JSON.stringify(item.content));
    else if (item.functionResponse) found.push(JSON.stringify(item.functionResponse));
    else if (item.role === 'tool') found.push(String(item.content));
    else Object.values(item).forEach(visit);
  };
  visit(body);
  return found;
}
