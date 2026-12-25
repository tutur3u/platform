import { afterEach, describe, expect, test } from 'bun:test';
import type { TextInput } from '../src/generate/types';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import { type Answer, chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const lmstudio = LOCAL_PROVIDERS.find(({ id }) => id === 'lmstudio')!;
const DONE = 'data: [DONE]\n\n';
const HALF = '{"found": "half';
/** Words of a model that must not be read as an error of the server, nor kept. */
const DECLINED = 'I will not say how to run out of memory.';

/** The same reply in the three ways a server may send it. */
const ways = (words: string, end: string, refusal?: string): [string, Answer][] => {
  const whole = () => Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: words, refusal: refusal ?? null }, finish_reason: end }] });
  return [
    ['a stream', () => sse(chunk({ role: 'assistant', content: words }), ...(refusal ? [chunk({ refusal })] : []), chunk({}, end), DONE)],
    ['one piece although a stream was asked for', whole],
    ['one piece from a server that will not stream', (body) => body.stream ? new Response(null, { status: 405 }) : whole()],
  ];
};

function open(answer: Answer) {
  const { fetcher, state } = fakeStudio({ loaded: 32_768, answer });
  const app = openWith(fetcher, cleanup);
  const generator = localGenerator(lmstudio, app.store, fetcher);
  const said: string[] = [];
  const ask = async (more: Partial<TextInput> = {}) => (await generator.prepareText!(MODEL))({
    system: 's', messages: [{ role: 'user', content: 'q' }], signal: AbortSignal.timeout(5_000), onDelta: (part) => said.push(part), ...more,
  });
  const work = () => app.generation.workspaceText({ provider: 'lmstudio', model: MODEL, system: 's', prompt: 'p', operation: 'process', background: true });
  const records = { instruction: 'Two notes', collectionName: 'Notes', fields: [{ key: 'title', label: 'Title', type: 'text' as const }], count: 2, locale: 'en' as const, model: MODEL, signal: AbortSignal.timeout(5_000) };
  return { app, state, generator, said, ask, work, records };
}

describe('a reply from a local model that is not whole', () => {
  for (const [way, answer] of ways(HALF, 'length')) test(`cut short in ${way}: a person can read it, a program gets an error`, async () => {
    expect(await open(answer).ask({ answer: true })).toBe(HALF);
    await expect(open(answer).ask({ whole: true })).rejects.toMatchObject({ code: 'model_output_limit' });
  });

  for (const [way, answer] of ways(HALF, 'content_filter')) test(`stopped by a filter in ${way}: an error for both`, async () => {
    await expect(open(answer).ask({ answer: true })).rejects.toMatchObject({ code: 'provider_filtered' });
    await expect(open(answer).ask({ whole: true })).rejects.toMatchObject({ code: 'provider_filtered' });
  });

  for (const [way, answer] of ways('Here is the list:', 'stop', DECLINED)) test(`declined after some words in ${way}: an error, and the model's words are not kept`, async () => {
    const { app, ask } = open(answer);
    const error = await ask({ answer: true }).then(() => undefined, (reason: Error) => reason);
    expect(error).toMatchObject({ code: 'generation_empty' });
    expect(`${error?.message} ${JSON.stringify(app.logger.list({}).entries)}`).not.toContain(DECLINED);
  });

  test('work in the background and a reply in a fixed format do not take half of one, and do not ask again', async () => {
    const answer = ways(HALF, 'length')[0]![1];
    const background = open(answer);
    await expect(background.work()).rejects.toMatchObject({ code: 'model_output_limit' });
    expect(background.state.chats).toHaveLength(1);
    const sorting = open(answer);
    await expect(sorting.ask({ onDelta: undefined, format: { name: 'sorted', schema: { type: 'object' } } })).rejects.toMatchObject({ code: 'model_output_limit' });
    expect(sorting.state.chats).toHaveLength(1);
  });

  test('declined in a fixed format, it is not asked again', async () => {
    const { state, ask } = open(ways('{"found":', 'stop', DECLINED)[0]![1]);
    await expect(ask({ onDelta: undefined, format: { name: 'sorted', schema: { type: 'object' } } })).rejects.toMatchObject({ code: 'generation_empty' });
    expect(state.chats).toHaveLength(1);
  });

  test('records cut short before the first are not asked for again, and those that came whole stay', async () => {
    for (const [, answer] of ways('{"records":[{"title":"Wil', 'length').slice(0, 2)) {
      const { state, generator, records } = open(answer);
      await expect(generator.stream!(records, { add: () => true, reset: () => {} })).rejects.toMatchObject({ code: 'model_output_limit' });
      expect(state.chats).toHaveLength(1);
    }
    // In one piece they are asked for in the fixed format first, then without it.
    const short = open(ways('{"records":[{"title":"Wil', 'length')[0]![1]);
    await expect(short.generator.generate(short.records)).rejects.toMatchObject({ code: 'model_output_limit' });
    expect(short.state.chats.map((body) => Boolean(body.response_format))).toEqual([true, false]);
    const { generator, records } = open(ways('{"records":[{"title":"Willow"},{"title":"Lo', 'length')[0]![1]);
    const kept: unknown[] = [];
    await generator.stream!(records, { add: (item) => { kept.push(item); return true; }, reset: () => {} });
    expect(kept).toEqual([{ title: 'Willow' }]);
  });

  for (const [way, answer] of ways('{"records":[{"title":"Willow"}]}', 'stop', DECLINED)) test(`records with a refusal in ${way} end as an error, and are not asked for again`, async () => {
    const { state, generator, records } = open(answer);
    await expect(generator.stream!(records, { add: () => true, reset: () => {} })).rejects.toMatchObject({ code: 'generation_empty' });
    // The third server first says that it will not stream.
    expect(state.chats.filter((body, at) => !(at === 0 && way.endsWith('will not stream')))).toHaveLength(1);
  });

  test('records asked for in one piece and declined are not asked for again', async () => {
    const { state, generator, records } = open(ways('{"records":[{"title":"Willow"}]}', 'stop', DECLINED)[0]![1]);
    await expect(generator.generate(records)).rejects.toMatchObject({ code: 'generation_empty' });
    expect(state.chats).toHaveLength(1);
  });

  test('a reply that ends in the ordinary way is kept, however its pieces are cut', async () => {
    const whole = `${[chunk({ role: 'assistant', content: 'It says "finish_reason":"length" there.' }), chunk({}, 'stop')].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}${DONE}`;
    const bytes = new TextEncoder().encode(whole);
    const { ask } = open(() => new Response(new ReadableStream({ start(controller) {
      for (let at = 0; at < bytes.length; at += 9) controller.enqueue(bytes.slice(at, at + 9));
      controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } }));
    expect(await ask({ whole: true })).toBe('It says "finish_reason":"length" there.');
  });
});
