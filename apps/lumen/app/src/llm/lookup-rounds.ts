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
  sent: { left: boolean; out?: boolean; /** How often a file went along as it is. */ files?: number };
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
 * `sends` is how often one of them may leave. When only the one for the answer is left, the model has to answer, whatever took the others.
 */
export async function answerInRounds(apiKey: string, input: TextInput, lookups: Lookups, ask: (round: Round, input: TextInput) => Promise<string>,
  { onceMore = false, sends = Infinity }: { onceMore?: boolean; sends?: number } = {}): Promise<string> {
  let tools = toolSet(lookups.tools);
  const before: ModelMessage[] = [];
  const sent: Round['sent'] = { left: false };
  let mayRepeat = onceMore;
  /** What the last lookups came back with. */
  let found: { type: 'json'; value: JSONValue }[] = [];
  /** The request, once a question for the person is out of it. */
  let asked = input;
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
      const text = await ask(round, { ...asked, onDelta, onUsage: (used) => { onUsage(used); input.onUsage?.(used); } });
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
    // One that may be repeated leaves room for that.
    const last = at >= lookups.rounds || sends - (sent.files ?? 0) <= (mayRepeat ? 2 : 1);
    // This request takes no more calls. A model that is not told so asks for one all the same, and then says nothing.
    if (last) for (const output of found) if (output.value && typeof output.value === 'object' && !Array.isArray(output.value)) output.value = { ...output.value, last: LAST_LOOKUP };
    const round: Round = { first: !before.length, tools, choice: last ? 'none' : 'auto', before, sent, calls: [], said: [] };
    let text = '';
    try { text = await request(round); } catch (error) {
      // Without a send left it would be refused, and the person would read that instead of why there is no answer.
      if (!mayRepeat || shown || sends <= (sent.files ?? 0) || !(error instanceof LumenError) || error.code !== 'generation_empty') throw error;
      // It takes the place of a round, or comes after the last one. The checks right before a request are made for it too.
      mayRepeat = false;
      input.signal.throwIfAborted();
      input.onAgain?.();
      continue;
    }
    if (!round.calls.length) return text;
    const put = (id: string, name: string, value: JSONValue) => {
      const output = { type: 'json' as const, value };
      found.push(output);
      before.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: name, output }] });
    };
    const done = answered(round.said);
    const questions = new Map<string, JSONValue>();
    let without = false;
    for (const { id, name, input: values } of round.calls) {
      const outcome = done.has(id) ? undefined : lookups.ask?.(name, values, text, round.calls.some((other) => other.name !== name));
      if (outcome === 'without') { without = true; break; }
      // No other request follows: the person's next message goes on from here.
      if (outcome && 'answer' in outcome) return outcome.answer;
      if (outcome) questions.set(id, outcome.result);
    }
    input.onAgain?.();
    if (without && lookups.unasked) {
      // Its own words in the wrong language would lead the model on, so nothing of that call stays.
      const { tool, texts } = lookups.unasked;
      const cut = (text: string) => texts.reduce((all, part) => all.replace(part, ''), text);
      const { [tool]: _, ...rest } = tools;
      tools = rest;
      asked = { ...input, system: cut(input.system), messages: input.messages.map((message, at) => at < input.messages.length - 1 ? message : { ...message, content: cut(message.content) }) };
      input.signal.throwIfAborted();
      // Once in an answer, and it takes the place of the round it spoiled. Otherwise a model that calls something again right after its last round ends without a word.
      at -= 1;
      continue;
    }
    before.push(...round.said);
    found = [];
    for (const { id, name, input: values } of round.calls) {
      if (done.has(id)) continue;
      input.signal.throwIfAborted();
      put(id, name, questions.get(id) ?? await lookups.call(name, values));
    }
    input.signal.throwIfAborted();
  }
}
