import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MediaExtraction } from '../src/data/media';
import { openDatabase } from '../src/db/database';
import type { GenerateInput, StreamRecords, TextInput } from '../src/generate/types';
import { keptOnce } from '../src/llm/prompt-cache';
import { llmGenerators } from '../src/llm/generator';
import { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';
import { closeAll, open, PROVIDERS, wire, WIRE } from './fixtures/answer-wire';
import { temporaryHome } from './helpers';

afterEach(closeAll);

const SAVES = ['openai', 'google'];
const RECORDS = JSON.stringify({ records: [{ title: 'From the model' }] });
type Body = Record<string, unknown>;

/** Sends one request of every kind Lumen has to one provider and returns what left. */
async function everyKind(provider: string, model: string, refuseFirst = false) {
  const { app } = await open(provider, () => new Response());
  const bodies: Record<string, Body[]> = {};
  const { start, text, end, whole } = WIRE[provider]!;
  const generator = (kind: string, words: string) => llmGenerators(app.secrets, async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Body;
    (bodies[kind] ??= []).push(body);
    if (refuseFirst && bodies[kind].length === 1) return Response.json({}, { status: 400 });
    if (!body.stream && !String(url).includes('streamGenerateContent')) return Response.json(whole(words));
    const pretend = wire(provider);
    for (const event of [...start, text(words), ...end]) pretend.raw(event);
    pretend.close();
    return pretend.response();
  }).find(({ id }) => id === provider)!;
  const signal = AbortSignal.timeout(20_000);
  const asked: TextInput = { system: 'Fixed rules', messages: [{ role: 'user', content: 'Records. Question: one' }], signal };
  const chat = { ...asked, stable: 0, heads: [8] };
  const onDelta = () => {};
  for (const [kind, input] of Object.entries({ single: asked, 'single, streamed': { ...asked, onDelta }, chat, 'chat, streamed': { ...chat, onDelta } })) {
    expect(await (await generator(kind, 'Yes').prepareText!(model))(input)).toBe('Yes');
  }
  if (refuseFirst) return bodies;
  const wanted = { collection: 'Notes', instruction: 'one', fields: [{ key: 'title', name: 'Title', type: 'text' }], count: 1, locale: 'en', model, signal } as unknown as GenerateInput;
  expect(await (await generator('records', RECORDS).prepare!(model))(wanted)).toHaveLength(1);
  let added = 0;
  await (await generator('records, streamed', RECORDS).prepareStream!(model))(wanted, { add: () => { added += 1; return true; }, reset() {} } as unknown as StreamRecords);
  expect(added).toBe(1);
  return bodies;
}

describe('what a provider is told to keep', () => {
  test.each(PROVIDERS)('no request of any kind may be saved there, where a provider would (%s)', async (provider) => {
    const bodies = await everyKind(provider, WIRE[provider]!.model);
    expect(Object.keys(bodies)).toHaveLength(6);
    for (const body of Object.values(bodies).flat()) {
      if (SAVES.includes(provider)) expect(body.store).toBe(false);
      // The others have no such default, and may not know the word.
      else expect(body).not.toHaveProperty('store');
      expect(body).not.toHaveProperty('previous_response_id');
      expect(body).not.toHaveProperty('conversation');
    }
  });

  test.each(SAVES)('nor when it is asked once more after it refused (%s)', async (provider) => {
    const google = provider === 'google';
    const bodies = await everyKind(provider, google ? 'gemini-4-neon' : 'gpt-6-luna', true);
    expect(Object.keys(bodies)).toHaveLength(4);
    for (const [kind, [first, second]] of Object.entries(bodies)) {
      expect([first!.store, second!.store]).toEqual([false, false]);
      if (kind.startsWith('chat')) expect(JSON.stringify(second)).not.toMatch(/cache/i);
      // The longer reply can be what was refused, so a single request still says that nothing is to be kept.
      else expect(second![google ? 'cacheControl' : 'prompt_cache_options']).toEqual(google ? { mode: 'OFF' } : { mode: 'explicit' });
      expect(JSON.stringify(second)).not.toMatch(/"(?:maxOutputTokens|max_output_tokens)":20000/);
      expect(JSON.stringify(first)).toMatch(/"(?:maxOutputTokens|max_output_tokens)":20000/);
    }
  });

  test('a single request drops the wish to keep nothing only where nothing else can have been refused', async () => {
    const retentions = async (model: string) => {
      const { single, chat, ...streamed } = await everyKind('openai', model, true);
      expect(streamed['single, streamed']!.map((body) => body.prompt_cache_retention)).toEqual(single!.map((body) => body.prompt_cache_retention));
      return [single, chat].map((bodies) => bodies!.map((body) => body.prompt_cache_retention));
    };
    // Nothing but the short time was asked for beside the question.
    expect(await retentions('gpt-4.1')).toEqual([['in_memory', undefined], ['in_memory', undefined]]);
    // Here also a longer reply, as this model thinks first.
    expect(await retentions('gpt-5.4')).toEqual([['in_memory', 'in_memory'], ['in_memory', undefined]]);
  });

  test('only a chat pays for keeping its start: GPT-5.6 and later, and Gemini 4', async () => {
    const say = (bodies: Record<string, Body[]>, field: string) => Object.fromEntries(Object.entries(bodies).map(([kind, [body]]) => [kind, body![field]]));
    const gpt = await everyKind('openai', 'gpt-6-luna');
    for (const [kind, [body]] of Object.entries(gpt)) {
      // Its own marks only. A chat has some, and without one nothing is kept.
      expect(body!.prompt_cache_options).toEqual({ mode: 'explicit' });
      expect(JSON.stringify(body).includes('prompt_cache_breakpoint')).toBe(kind.startsWith('chat'));
    }
    const off = { mode: 'OFF' };
    expect(say(await everyKind('google', 'gemini-4-neon'), 'cacheControl')).toEqual({
      single: off, 'single, streamed': off, chat: undefined, 'chat, streamed': undefined, records: off, 'records, streamed': off,
    });
    for (const [provider, model] of [['google', 'gemini-3.8-flash'], ['anthropic', 'claude-haiku-5-5'], ['tuturuuu-ai', 'google/gemini-4-neon']] as const) {
      const { single, records } = await everyKind(provider, model);
      expect(JSON.stringify([single, records])).not.toMatch(/cache/i);
    }
  }, 20_000);

  test('older OpenAI models keep a single request for the short time too, and GPT-5.5 is not asked what it refuses', () => {
    expect(keptOnce('openai', 'gpt-5.4')).toEqual({ options: { openai: { promptCacheRetention: 'in_memory' } } });
    for (const model of ['gpt-5.5', 'gpt-4o', 'o3-mini']) expect(keptOnce('openai', model)).toEqual({});
  });

  test('a picture sent to Google is not saved there', async () => {
    const { app } = await open('google', () => new Response());
    const { home, cleanup } = temporaryHome();
    const path = join(home, 'tree.png');
    writeFileSync(path, 'invented');
    const bodies: Body[] = [];
    const db = openDatabase(':memory:');
    const media = new MediaExtraction(app.secrets, new UsageStore(db, new ModelCatalog(home)), async (_, init) => { bodies.push(JSON.parse(String(init?.body))); return Response.json(WIRE.google!.whole('A tree')); });
    expect(await media.process(path, 'image/png', 'Tree', { provider: 'google', locale: 'en', consent: true })).toBe('A tree');
    db.close();
    cleanup();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.store).toBe(false);
  });
});

test('OpenAI thinks and is asked again without anything saved there: the chat itself is sent again', async () => {
  const thought = { type: 'reasoning', id: 'rs_1', encrypted_content: 'sealed-thought' };
  const { calls, send, detail } = await open('openai', () => {
    const pretend = wire('openai');
    pretend.raw({ type: 'response.created', response: { id: 'resp_1', created_at: 1, model: 'gpt-6-luna' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 0, item: { ...thought, encrypted_content: null } });
    pretend.raw({ type: 'response.reasoning_summary_part.added', item_id: 'rs_1', output_index: 0, summary_index: 0 });
    pretend.raw({ type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', output_index: 0, summary_index: 0, delta: 'Looked at the trees' });
    pretend.raw({ type: 'response.reasoning_summary_part.done', item_id: 'rs_1', output_index: 0, summary_index: 0 });
    pretend.raw({ type: 'response.output_item.done', output_index: 0, item: thought });
    pretend.start();
    pretend.say('A willow');
    pretend.end();
    return pretend.response();
  });
  for (let count = 0; count < 2; count += 1) expect((await (await send('summary')).until()).at(-1)?.type).toBe('done');
  const { turns } = await detail();
  expect(turns.map(({ answer, activity }) => [answer, activity?.summary])).toEqual(Array(2).fill(['A willow', 'Looked at the trees']));
  // Each question is also read for changes, by requests that are not streamed. Nothing of those is kept either.
  expect(calls.filter(({ body }) => body.store !== false)).toEqual([]);
  const answers = calls.filter(({ body }) => body.stream);
  expect(answers).toHaveLength(2);
  const again = JSON.stringify(answers[1]!.body);
  expect(again).toContain('A willow');
  // Nothing in it points to something OpenAI would have to have kept.
  for (const { body } of calls) expect(JSON.stringify(body)).not.toMatch(/rs_1|resp_1|sealed-thought|item_reference|previous_response_id/);
});
