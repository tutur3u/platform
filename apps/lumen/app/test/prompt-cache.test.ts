import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { logAiCall, type TokenUsage } from '../src/generate/ai-logging';
import type { TextInput } from '../src/generate/types';
import { llmGenerators } from '../src/llm/generator';
import { ollamaChat } from '../src/llm/ollama-chat';
import { cachedRequest } from '../src/llm/prompt-cache';
import { parseGateway } from '../src/model-catalog/gateway';
import { ModelCatalog } from '../src/model-catalog/service';
import type { CatalogModel } from '../src/model-catalog/types';
import { UsageStore } from '../src/usage/service';
import { closeAll, open, PRICED, PROVIDERS, wire, WIRE } from './fixtures/answer-wire';
import { temporaryHome } from './helpers';

afterEach(closeAll);

const RECORDS = 'Records:\n[1] The willow is a tree.';
type Message = TextInput['messages'][number];
const question = (text: string, middle = ''): Message => ({ role: 'user', content: `${RECORDS}${middle}\n\nQuestion: ${text}` });
const answer = (content: string): Message => ({ role: 'assistant', content });
/** Three questions of one chat. What is private to one question goes out once and is gone from the next request. */
const FIRST = [question('one', '\nToday is Monday')];
const SECOND = [question('one'), answer('A willow.'), question('two', '\nToday is Tuesday')];
const THIRD = [question('one'), answer('A willow.'), question('two'), answer('Still.'), question('three', '\nToday is Friday')];

const headsOf = (messages: Message[]) => messages.map(({ role }) => role === 'user' ? RECORDS.length : 0);

/** What one request looks like when it leaves. */
async function bodyOf(provider: string, model: string, input: Partial<TextInput>, reply: (call: number) => Response = () => Response.json(WIRE[provider]!.whole('Yes'))) {
  const opened = await open(provider, () => new Response());
  const bodies: Record<string, unknown>[] = [];
  const run = await llmGenerators(opened.app.secrets, async (_, init) => { bodies.push(JSON.parse(String(init?.body))); return reply(bodies.length); })
    .find(({ id }) => id === provider)!.prepareText!(model);
  const { messages = FIRST } = input;
  await run({ system: 'Fixed rules', messages, heads: headsOf(messages), signal: AbortSignal.timeout(20_000), ...input });
  return bodies;
}
const CACHE_WORDS = /cache|retention|breakpoint|ttl/i;
interface Block { text: string; cache_control?: unknown; prompt_cache_breakpoint?: unknown }
const blocks = (body: Record<string, unknown>) => ((body.messages ?? body.input) as { role: string; content: string | Block[] }[])
  .flatMap(({ role, content }) => typeof content === 'string' ? [{ role, text: content } as Block & { role: string }] : content.map((block) => ({ role, ...block })));

describe('what goes to a provider', () => {
  test.each(PROVIDERS)('a single request has no mark and no name, and no request carries the length of a start (%s)', async (provider) => {
    const [single] = await bodyOf(provider, WIRE[provider]!.model, {});
    const { prompt_cache_options: wish, ...others } = single!;
    expect(JSON.stringify(others)).not.toMatch(CACHE_WORDS);
    // Only its own marks, and there are none, so nothing is kept.
    expect(wish).toEqual(provider === 'openai' ? { mode: 'explicit' } : undefined);
    expect(JSON.stringify(single)).toContain('Today is Monday');
    const [chat] = await bodyOf(provider, WIRE[provider]!.model, { stable: 0 });
    for (const body of [single, chat]) expect(JSON.stringify(body)).not.toMatch(/"heads?"/);
    // Neither a day nor an hour, and no stored object.
    expect(JSON.stringify(chat)).not.toMatch(/"1h"|"12h"|"24h"|cachedContent|cached_content/);
    if (provider === 'google' || provider === 'tuturuuu-ai') expect(chat).toEqual(single!);
  });

  test('Anthropic is asked for the short time, at the fixed text and where the two newest questions stay the same', async () => {
    const mark = { type: 'ephemeral' };
    const [first] = await bodyOf('anthropic', 'claude-haiku-5-5', { stable: 0 });
    expect(first!.system).toEqual([{ type: 'text', text: 'Fixed rules', cache_control: mark }]);
    expect(blocks(first!).map(({ text, cache_control }) => [text, cache_control])).toEqual([[RECORDS, mark], ['\nToday is Monday\n\nQuestion: one', undefined]]);
    const [third] = await bodyOf('anthropic', 'claude-haiku-5-5', { stable: 2, messages: THIRD });
    expect(blocks(third!).map(({ cache_control }) => Boolean(cache_control))).toEqual([false, false, false, true, false, false, true, false]);
    expect(JSON.stringify(third).match(/cache_control/g)).toHaveLength(3);
  });

  test('GPT-5.6 and later keep only up to the marks, for the time they always use', async () => {
    const mark = { mode: 'explicit' };
    const [third] = await bodyOf('openai', 'gpt-6-luna', { stable: 2, messages: THIRD });
    expect(third!.prompt_cache_options).toEqual({ mode: 'explicit' });
    expect(third).not.toHaveProperty('instructions');
    expect(blocks(third!).map(({ prompt_cache_breakpoint: found }) => found)).toEqual([mark, undefined, undefined, undefined, mark, undefined, undefined, mark, undefined]);
    expect(third).not.toHaveProperty('prompt_cache_key');
  });

  test.each(['anthropic', 'openai'])('the start up to a mark is the same bytes in the next request (%s)', async (provider) => {
    const sent = [];
    for (const messages of [FIRST, SECOND, THIRD]) {
      const [body] = await bodyOf(provider, WIRE[provider]!.model, { stable: Math.max(0, messages.length - 3), messages });
      sent.push([JSON.stringify(body!.system ?? ''), ...blocks(body!).map(({ role, text }) => JSON.stringify([role, text]))]);
    }
    for (const [index, now] of sent.slice(0, -1).entries()) {
      // Everything but the rest of the newest question.
      const kept = now.slice(0, -1);
      expect(sent[index + 1]!.slice(0, kept.length)).toEqual(kept);
    }
  });

  test('older OpenAI models get one name for every chat and the short time where a day is the usual one', () => {
    const optionsOf = (model: string) => cachedRequest('openai', model, { system: 's', messages: FIRST, heads: headsOf(FIRST), stable: 0 }).options?.openai;
    const short = { promptCacheKey: 'lumen-chat', promptCacheRetention: 'in_memory' };
    for (const model of ['gpt-5', 'gpt-5-codex', 'gpt-5.1', 'gpt-5.1-codex-mini', 'gpt-5.2', 'gpt-5.4', 'gpt-4.1', 'gpt-5.4-2026-03-05']) expect(optionsOf(model)).toEqual(short);
    // GPT-5.5 refuses the short time, and the others have no longer one.
    for (const model of ['gpt-5.5', 'gpt-5.5-pro', 'gpt-5-mini', 'gpt-5.4-mini', 'gpt-4o', 'o3-mini']) expect(optionsOf(model)).toEqual({ promptCacheKey: 'lumen-chat' });
    for (const model of ['gpt-5.6-sol', 'gpt-6-luna', 'gpt-6.3-astra', 'gpt-10']) expect(optionsOf(model)).toEqual({ promptCacheOptions: { mode: 'explicit' } });
  });

  test('a summary is still asked for in a chat', async () => {
    const [body] = await bodyOf('openai', 'gpt-5.4', { stable: 0, onSummary: () => {} });
    expect(body).toMatchObject({ prompt_cache_key: 'lumen-chat', prompt_cache_retention: 'in_memory', reasoning: { summary: 'auto' } });
  });

  test.each([undefined, () => {}])('a model that refuses this is asked once more without it', async (onDelta) => {
    const bodies = await bodyOf('openai', 'gpt-4.1', { stable: 0, onDelta }, (call) => call === 1 ? Response.json({ error: { message: 'no' } }, { status: 400 }) : Response.json(WIRE.openai!.whole('Yes')));
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[0])).toMatch(CACHE_WORDS);
    expect(JSON.stringify(bodies[1])).not.toMatch(CACHE_WORDS);
  });

  test('a start that is missing, blank or the whole message leaves the message in one piece', () => {
    for (const [content, heads] of [['one', undefined], ['one', []], ['one', [0]], ['  one', [2]], ['one  ', [3]], ['one', [9]]] as [string, number[] | undefined][]) {
      const { messages } = cachedRequest('anthropic', 'claude-haiku-5-5', { system: 's', messages: [{ role: 'user', content }], heads, stable: 0 });
      expect(messages).toEqual([{ role: 'user', content }]);
    }
  });

  test('a start never ends inside a letter', () => {
    const tone = 'e\u0302\u0301', family = '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}';
    for (const letter of ['\u{1f333}', tone, family]) {
      const content = `tree ${letter} question`;
      for (let head = 1; head < content.length; head += 1) {
        const [{ content: sent }] = cachedRequest('anthropic', 'claude-haiku-5-5', { system: 's', messages: [{ role: 'user', content }], heads: [head], stable: 0 }).messages as unknown as [{ content: { text: string }[] }];
        const [start, rest] = sent.map(({ text }) => text) as [string, string];
        expect(start + rest).toBe(content);
        expect(start).toHaveLength(head > 5 && head < 5 + letter.length ? 5 : head);
        expect([start.isWellFormed(), rest.isWellFormed()]).toEqual([true, true]);
      }
      // With nothing before the letter there is no start to keep.
      expect(cachedRequest('anthropic', 'claude-haiku-5-5', { system: 's', messages: [{ role: 'user', content: letter }], heads: [1], stable: 0 }).messages).toEqual([{ role: 'user', content: letter }]);
    }
  });
});

/** 10,000 tokens read, 6,000 of them kept from before and 3,000 kept now where a provider says so, and 100 written. */
const COUNTS: Record<string, { usage: Record<string, unknown>; read: number; written?: number }> = {
  openai: { read: 6_000, written: 3_000, usage: { input_tokens: 10_000, input_tokens_details: { cached_tokens: 6_000, cache_write_tokens: 3_000 }, output_tokens: 100 } },
  // The only one whose input number leaves the cached part out.
  anthropic: { read: 6_000, written: 3_000, usage: { input_tokens: 1_000, cache_read_input_tokens: 6_000, cache_creation_input_tokens: 3_000, output_tokens: 100 } },
  google: { read: 6_000, usage: { promptTokenCount: 10_000, cachedContentTokenCount: 6_000, candidatesTokenCount: 100, totalTokenCount: 10_100 } },
  'tuturuuu-ai': { read: 6_000, usage: { prompt_tokens: 10_000, prompt_tokens_details: { cached_tokens: 6_000 }, completion_tokens: 100, total_tokens: 10_100 } },
  ollama: { read: 6_000, usage: { prompt_tokens: 10_000, prompt_tokens_details: { cached_tokens: 6_000 }, completion_tokens: 100, total_tokens: 10_100 } },
};
/** Puts other counts wherever an event has some. */
function counted(value: unknown, usage: Record<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((item) => counted(item, usage));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, ['usage', 'usageMetadata'].includes(key) ? usage : counted(item, usage)]));
}

describe.each([...PROVIDERS, 'ollama'])('what %s says it read again', (provider) => {
  const { usage, read, written } = COUNTS[provider]!;
  const { start, text, end, whole, model } = WIRE[provider]!;
  test.each(['streamed', 'whole', 'whole although a stream was asked for'])('is counted once and priced at its own rate (%s)', async (how) => {
    const { app, send, detail } = await open(provider, (_, call) => {
      if (how === 'whole' && call === 1) return new Response(null, { status: 405 });
      if (how !== 'streamed') return Response.json(counted(whole('A willow'), usage));
      const pretend = wire(provider);
      for (const event of [...start, text('A willow'), ...end]) pretend.raw(counted(event, usage));
      pretend.close();
      return pretend.response();
    });
    expect((await (await send()).until()).at(-1)?.type).toBe('done');
    const [turn] = (await detail()).turns;
    expect(turn!.activity!.speed).toMatchObject({ inputTokens: 10_000, cacheReadTokens: read, outputTokens: 100 });
    expect(turn!.activity!.speed!.cacheWriteTokens).toBe(written);
    const rate = PRICED.find((item) => item.id === model || (item.provider === provider && item.model === model));
    const price = (value: string | undefined, tokens: number) => tokens ? Number(value) * tokens : 0;
    const cost = provider === 'ollama' ? 0 : price(rate!.input, 10_000 - read - (written ?? 0)) + price(rate!.cacheRead, read) + price(rate!.cacheWrite, written ?? 0) + price(rate!.output, 100);
    expect(turn!.usage).toMatchObject({ inputTokens: 10_000, outputTokens: 100, totalTokens: 10_100 });
    expect(turn!.usage!.costUsd).toBeCloseTo(cost, 9);
    expect(app.db.query('SELECT input_tokens AS input, output_tokens AS output FROM ai_usage').all()).toEqual([{ input: 10_000, output: 100 }]);
  });
});

test('nothing in a request to a model on this computer changes from one question to the next but the question', async () => {
  const { calls, send } = await open('ollama', () => Response.json(WIRE.ollama!.whole('Yes')));
  for (let count = 0; count < 2; count += 1) await (await send()).until();
  const [first, second] = calls.map(({ body: { messages: _, ...rest } }) => rest);
  expect(second).toEqual(first!);
  expect(Object.keys(first!).sort()).toEqual(['model', 'stream', 'stream_options']);
  expect(JSON.stringify(calls[0]!.body)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test('Ollama says in its own words what it still had, streamed or whole', async () => {
  const reply = { done: true, done_reason: 'stop', message: { content: 'Yes' }, prompt_eval_count: 11, prompt_eval_cached_count: 8, eval_count: 2 };
  const ask = async (stream: boolean) => (await ollamaChat(4_096, async () => new Response(`${JSON.stringify(reply)}\n`))('http://localhost:11434/v1/chat/completions',
    { method: 'POST', body: JSON.stringify({ model: 'small:latest', messages: [], stream }) })).text();
  const counts = '"usage":{"prompt_tokens":11,"completion_tokens":2,"total_tokens":13,"prompt_tokens_details":{"cached_tokens":8}}';
  for (const stream of [true, false]) expect(await ask(stream)).toContain(counts);
});

describe('the cost', () => {
  const PRICES = { id: 'google/tree', provider: 'google', model: 'tree', name: 'Tree', context: 1_000_000, capabilities: [], input: '0.00001', output: '0.0001', cacheRead: '0.000001', cacheWrite: '0.0000125' } satisfies CatalogModel;
  function costs(model: CatalogModel) {
    const { db } = new Store(openDatabase(':memory:'));
    const catalog = { get: () => ({ updatedAt: 0, models: [model] }) } as unknown as ModelCatalog;
    const store = new UsageStore(db, catalog);
    return { cost: (used: TokenUsage) => store.record('ask', 'google', 'tree', used).costUsd, done: () => db.close() };
  }

  test('each token has one price', () => {
    const { cost, done } = costs(PRICES);
    expect(cost({ inputTokens: 1_000, outputTokens: 10 })).toBeCloseTo(0.011, 9);
    expect(cost({ inputTokens: 1_000, cacheReadTokens: 1_000, outputTokens: 10 })).toBeCloseTo(0.002, 9);
    expect(cost({ inputTokens: 1_000, cacheReadTokens: 700, cacheWriteTokens: 200, outputTokens: 10 })).toBeCloseTo(0.0052, 9);
    done();
  });

  test('is unknown without the price of a part that was used, or with parts larger than the whole', () => {
    const { cacheRead: _, ...noRead } = PRICES;
    const first = costs(noRead);
    expect(first.cost({ inputTokens: 1_000, cacheReadTokens: 1, outputTokens: 10 })).toBeNull();
    expect(first.cost({ inputTokens: 1_000, outputTokens: 10 })).toBeCloseTo(0.011, 9);
    first.done();
    const { cacheWrite: __, ...noWrite } = PRICES;
    const second = costs(noWrite);
    expect(second.cost({ inputTokens: 1_000, cacheWriteTokens: 1, outputTokens: 10 })).toBeNull();
    expect(second.cost({ inputTokens: 1_000, cacheReadTokens: 800, cacheWriteTokens: 300, outputTokens: 10 })).toBeNull();
    expect(second.cost({ cacheReadTokens: 800, outputTokens: 10 })).toBeNull();
    second.done();
  });

  test('takes the price step of the whole question, cached or not', () => {
    const steps = (low: string, high: string) => [{ cost: low, min: 0, max: 1_001 }, { cost: high, min: 1_001 }];
    const { cost, done } = costs({ ...PRICES, inputTiers: steps('0.00001', '0.00002'), outputTiers: steps('0.0001', '0.0002'), cacheReadTiers: steps('0.000001', '0.000002'), cacheWriteTiers: steps('0.0000125', '0.000025') });
    expect(cost({ inputTokens: 1_000, cacheReadTokens: 900, outputTokens: 10 })).toBeCloseTo(0.0029, 9);
    expect(cost({ inputTokens: 2_000, cacheReadTokens: 1_000, cacheWriteTokens: 900, outputTokens: 10 })).toBeCloseTo(0.0285, 9);
    done();
  });
});

test('two tries of one answer add up, and nothing cached is left out', async () => {
  const seen: TokenUsage[] = [];
  const details = (cacheReadTokens: number, cacheWriteTokens?: number) => ({ inputTokenDetails: { cacheReadTokens, cacheWriteTokens } });
  await logAiCall(undefined, 'ask', { provider: 'p', model: 'm' }, undefined, () => 0, async (report) => {
    report({ inputTokens: 10, outputTokens: 1, ...details(4, 2) });
    report({ inputTokens: 20, outputTokens: 2, ...details(5) });
  }, (used) => seen.push(used));
  await logAiCall(undefined, 'ask', { provider: 'p', model: 'm' }, undefined, () => 0, async (report) => report({ inputTokens: 10, outputTokens: 1, ...details(0, 0) }), (used) => seen.push(used));
  expect(seen).toEqual([{ inputTokens: 30, cacheReadTokens: 9, cacheWriteTokens: 2, outputTokens: 3,
    requests: [{ inputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 1 }, { inputTokens: 20, cacheReadTokens: 5, outputTokens: 2 }] }, { inputTokens: 10, outputTokens: 1 }]);
});

test('the model list knows what cached input costs, also right after an update from a Lumen that did not', async () => {
  const pricing = { input: '0.00001', output: '0.0001', input_cache_read: '0.000001', input_cache_write: '0.0000125', input_cache_read_tiers: [{ cost: '0.000001', min: 0 }] };
  expect(parseGateway({ data: [{ id: 'anthropic/claude-tree-1.5', name: 'Tree', type: 'language', context_window: 9, pricing }] }))
    .toMatchObject([{ model: 'claude-tree-1-5', cacheRead: '0.000001', cacheWrite: '0.0000125', cacheReadTiers: [{ cost: '0.000001', min: 0 }] }]);
  const saved = async (cacheRead?: string) => {
    const { home, cleanup } = temporaryHome();
    writeFileSync(join(home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: [{ id: 'google/old', provider: 'google', model: 'old', name: 'Old', context: 1, capabilities: [], cacheRead }] }));
    const catalog = new ModelCatalog(home, (async () => { throw new TypeError('no network'); }) as unknown as typeof fetch);
    const { models } = await catalog.list();
    cleanup();
    return models.some(({ model }) => model === 'old');
  };
  expect(await saved('0.000001')).toBe(true);
  // Its prices would be missing or wrong, so it counts as no list.
  expect(await saved()).toBe(false);
});
