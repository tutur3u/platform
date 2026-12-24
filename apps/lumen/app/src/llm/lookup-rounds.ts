import { type JSONValue, jsonSchema, type ModelMessage, type ToolSet } from 'ai';
import { generationErrorCode, tokenCounter } from '../generate/ai-logging';
import type { TextInput } from '../generate/types';
import { LumenError } from '../errors';
import { LAST_LOOKUP } from '../lookups/tools';
import { containsSecret } from '../secrets/redact';

type Lookups = NonNullable<TextInput['lookups']>;
export interface LookupCall { id: string; name: string; input: unknown }

/** One request of an answer that may take several, and what came back besides words. */
export interface Round {
  first: boolean;
  tools: ToolSet;
  /** `none` in the last one: the tools stay in the request, so that its start is the same, but the model has to answer. */
  choice: 'auto' | 'none';
  /** What earlier rounds said and got, after the messages of the question. */
  before: ModelMessage[];
  /** Whether any request of this answer has gone out, and whether this one has. */
  sent: { left: boolean; out?: boolean };
  calls: LookupCall[];
  /** The model's own message, with what its provider wants back unchanged, such as a signature of its thinking. */
  said: ModelMessage[];
}

/** Without a function that runs them, the library hands a call over and ends the request. Lumen decides what happens next. */
const toolSet = (tools: Lookups['tools']): ToolSet => Object.fromEntries(tools.map(({ name, description, parameters }) =>
  [name, { description, inputSchema: jsonSchema(parameters as Parameters<typeof jsonSchema>[0]) }]));

/** The library answers a call it cannot read by itself. */
const answered = (messages: readonly ModelMessage[]) => new Set(messages.flatMap(({ role, content }) =>
  role === 'tool' ? content.flatMap((part) => part.type === 'tool-result' ? [part.toolCallId] : []) : []));

/**
 * Asks until the model answers. Each round is a request of its own, so whatever is checked right before a request is
 * checked for every one of them, with all the records it holds by then, and each is counted by itself.
 * With `onceMore` a reply without a word is asked for a second time, once for the whole answer and only while nothing of it was shown.
 */
export async function answerInRounds(apiKey: string, input: TextInput, lookups: Lookups, ask: (round: Round, input: TextInput) => Promise<string>, onceMore = false): Promise<string> {
  const tools = toolSet(lookups.tools);
  const before: ModelMessage[] = [];
  const sent: Round['sent'] = { left: false };
  let mayRepeat = onceMore;
  /** Whether this round showed a word. */
  let shown = false;
  const onDelta = input.onDelta && ((part: string) => { shown ||= Boolean(part.trim()); input.onDelta?.(part); });
  /** One request, with an error in what it came back with as its own. */
  const request = async (round: Round) => {
    const { usage, onUsage } = tokenCounter();
    const began = performance.now();
    let errorCode: string | undefined;
    sent.out = shown = false;
    try {
      const text = await ask(round, { ...input, onDelta, onUsage: (used) => { onUsage(used); input.onUsage?.(used); } });
      // It was told to answer.
      if (round.calls.length && round.choice === 'none') throw new LumenError('generation_empty', 502);
      if (containsSecret(JSON.stringify(round.calls), apiKey)) throw new LumenError('provider_key_echoed', 502);
      return text;
    } catch (error) {
      errorCode = generationErrorCode(error);
      throw error;
    } finally {
      if (sent.out) lookups.onRequest?.(usage, { durationMs: Math.round(performance.now() - began), errorCode });
    }
  };
  for (let at = 0; ; at += 1) {
    const round: Round = { first: !before.length, tools, choice: at >= lookups.rounds ? 'none' : 'auto', before, sent, calls: [], said: [] };
    let text = '';
    try { text = await request(round); } catch (error) {
      if (!mayRepeat || shown || !(error instanceof LumenError) || error.code !== 'generation_empty') throw error;
      // It takes the place of a round, or comes after the last one. The checks right before a request are made for it too.
      mayRepeat = false;
      input.signal.throwIfAborted();
      input.onAgain?.();
      continue;
    }
    if (!round.calls.length) return text;
    input.onAgain?.();
    before.push(...round.said);
    const done = answered(round.said);
    // The next request takes no more calls. A model that is not told so asks for one all the same, and then says nothing.
    const last = at + 1 >= lookups.rounds;
    for (const { id, name, input: values } of round.calls) {
      if (done.has(id)) continue;
      input.signal.throwIfAborted();
      const value: JSONValue = await lookups.call(name, values);
      before.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: name, output: { type: 'json', value: last && value && typeof value === 'object' && !Array.isArray(value) ? { ...value, last: LAST_LOOKUP } : value } }] });
    }
    input.signal.throwIfAborted();
  }
}
