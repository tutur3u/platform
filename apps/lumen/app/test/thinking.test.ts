import { afterEach, describe, expect, test } from 'bun:test';
import { THINKING_LIMIT, trackActivity } from '../src/chat/activity';
import type { ThinkingKind } from '../src/chat/types';
import { CHANGES_SETTING } from '../src/chat-changes/types';
import { summaryOptions } from '../src/llm/generator';
import { quickAnswer } from '../src/llm/reply-room';
import { saveModelSettings } from '../src/local-ai/model-settings';
import { registerSecret } from '../src/secrets/redact';
import { dispatch } from '../src/server/router';
import { closeAll, type Event, open, wire, WIRE } from './fixtures/answer-wire';
import { canaryKey } from './helpers';

afterEach(closeAll);

const thoughts = (events: Event[]) => events.flatMap((event) => event.type === 'thinking' ? [event.text] : []).join('');
const localThought = (text: string, field = 'reasoning') => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', [field]: text }, finish_reason: null }] });
const summaryPart = (index: number, deltas: string[]) => [
  { type: 'response.reasoning_summary_part.added', item_id: 't', output_index: 0, summary_index: index },
  ...deltas.map((delta) => ({ type: 'response.reasoning_summary_text.delta', item_id: 't', output_index: 0, summary_index: index, delta })),
];

describe('thinking kept with an answer', () => {
  const track = () => {
    let time = 0;
    const shown: [string, ThinkingKind][] = [];
    const trace = trackActivity('standard', () => {}, (text, kind) => shown.push([text, kind]), () => time);
    return { trace, shown, at: (ms: number) => { time = ms; } };
  };

  test('is timed from its first piece to the first visible word', () => {
    const { trace, shown, at } = track();
    at(100);
    trace.thinking('Two notes ', 'full');
    at(400);
    trace.answering();
    trace.thinking('match', 'full');
    at(900);
    trace.answering();
    trace.answered();
    expect(trace.activity.thinking).toEqual({ text: 'Two notes match', kind: 'full', ms: 300 });
    expect(shown.map(([text]) => text).join('')).toBe('Two notes match');
  });

  test('hides a secret split over pieces, in what is shown and in what is kept', () => {
    const secret = canaryKey();
    registerSecret(secret);
    for (let at = 1; at < secret.length; at += 1) {
      const { trace, shown } = track();
      for (const part of ['The key ', secret.slice(0, at), secret.slice(at), ' is in a note']) trace.thinking(part, 'full');
      trace.answered();
      expect(trace.activity.thinking?.text).toBe('The key [redacted] is in a note');
      expect(shown.map(([text]) => text).join('')).toBe('The key [redacted] is in a note');
    }
  });

  test('has a limit, and a word cut by it is left out', () => {
    const secret = canaryKey();
    registerSecret(secret);
    const { trace, shown } = track();
    trace.thinking('word '.repeat(THINKING_LIMIT / 5 - 4), 'full');
    trace.thinking(secret + ' and more '.repeat(500), 'full');
    trace.answered();
    const text = trace.activity.thinking!.text;
    expect(text.length).toBeLessThanOrEqual(THINKING_LIMIT);
    expect(text).not.toContain(secret.slice(0, 8));
    expect(shown.map(([part]) => part).join('')).toBe(text);
  });

  test('keeps to its limit when hiding secrets makes it longer, without a gap', () => {
    for (const parts of [Array.from({ length: 1_500 }, () => '&key=a '), ['&key=a '.repeat(1_100)]]) {
      const { trace, shown } = track();
      for (const part of parts) trace.thinking(part, 'full');
      trace.thinking('a b c', 'full');
      trace.answered();
      const text = trace.activity.thinking!.text;
      expect(text.length).toBeLessThanOrEqual(THINKING_LIMIT);
      expect(text.length).toBeGreaterThan(THINKING_LIMIT - 50);
      expect(new Set(text.trim().split(' '))).toEqual(new Set(['&key=[redacted]']));
      expect(shown.map(([part]) => part).join('')).toBe(text);
    }
  });

  test('is absent when nothing came back, or only spaces', () => {
    for (const parts of [[''], [' ', '\n\n', '  ']]) {
      const { trace, shown } = track();
      for (const part of parts) trace.thinking(part, 'full');
      trace.answering();
      trace.answered();
      expect(trace.activity).not.toHaveProperty('thinking');
      expect(shown).toEqual([]);
    }
  });

  test('starts at its first word', () => {
    const { trace, shown } = track();
    for (const part of ['\n\n', ' Two ', 'notes']) trace.thinking(part, 'full');
    trace.answered();
    expect(trace.activity.thinking?.text).toBe('Two notes');
    expect(shown.map(([text]) => text).join('')).toBe('Two notes');
  });
});

for (const field of ['reasoning', 'reasoning_content']) {
  test(`a model on this computer shows its ${field} while it thinks, and never reads it back`, async () => {
    const first = wire('ollama');
    const second = wire('ollama');
    const { calls, send, detail } = await open('ollama', (_, call) => (call === 1 ? first : second).response());
    const reply = await send();
    first.raw(localThought('Private thought about ', field));
    // The answer has not started yet.
    expect(thoughts(await reply.until((events) => thoughts(events).includes('about ')))).toBe('Private thought about ');
    first.raw(localThought('Willow', field));
    first.say('It is a willow [1]');
    first.end();
    const events = await reply.until();
    expect(events.at(-1)?.type).toBe('done');
    expect(reply.said()).toBe('It is a willow [1]');
    const [turn] = (await detail()).turns;
    expect(turn!.answer).toBe('It is a willow [1]');
    expect(turn!.activity?.thinking).toMatchObject({ text: 'Private thought about Willow', kind: 'full' });
    expect(turn!.activity?.steps.find((step) => step.kind === 'context')).toMatchObject({ count: 1, of: 1 });
    expect(turn!.activity!.thinking!.ms).toBeGreaterThanOrEqual(0);
    const again = await send();
    second.say('Yes');
    second.end();
    await again.until();
    expect(JSON.stringify(calls[1]!.body)).toContain('It is a willow');
    expect(JSON.stringify(calls[1]!.body)).not.toContain('Private thought');
  });
}

test('thinking is left out of the chat export and goes with its chat', async () => {
  const pretend = wire('ollama');
  const { app, send, detail, stored } = await open('ollama', () => pretend.response());
  const reply = await send();
  pretend.raw(localThought('Private thought'));
  pretend.say('It is a willow');
  pretend.end();
  expect((await reply.until()).at(-1)?.type).toBe('done');
  expect(stored()).toContain('Private thought');
  const { thread } = await detail();
  app.db.query('UPDATE chat_threads SET updated_at = 1').run();
  const request = (method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://lumen.test${path}`,
    { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }));
  const { token } = await request('POST', '/api/retention/preview', { category: 'chat', keep: 7 }) as { token: string };
  const exported = JSON.stringify(await request('GET', `/api/retention/${token}/export`));
  expect(exported).toContain('It is a willow');
  expect(exported).not.toContain('Private thought');
  await request('DELETE', `/api/chat/${thread.id}`);
  expect(stored()).not.toContain('Private thought');
});

test("thoughts in Ollama's own form are shown too", async () => {
  const lines = [{ message: { thinking: 'Private thought ' } }, { message: { thinking: 'ends' } }, { message: { content: 'It is a willow' } },
    { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 5 }];
  const { send, detail } = await open('ollama', () => new Response(lines.map((line) => JSON.stringify(line) + '\n').join('')),
    (fetcher) => async (input, init) => String(input).endsWith('/api/ps') ? new Response(null, { status: 404 }) : fetcher(input, init));
  const events = await (await send()).until();
  expect(events.at(-1)?.type).toBe('done');
  expect(thoughts(events)).toBe('Private thought ends');
  expect((await detail()).turns[0]).toMatchObject({ answer: 'It is a willow', activity: { thinking: { text: 'Private thought ends', kind: 'full' } } });
});

test('with reasoning off, thoughts of a local model are neither sent nor kept', async () => {
  for (const reasoning of ['off', 'none']) {
    const pretend = wire('ollama');
    const { app, send, detail, stored } = await open('ollama', () => pretend.response());
    saveModelSettings(app.store, 'ollama', WIRE.ollama!.model, { reasoning });
    const reply = await send();
    pretend.raw(localThought('Private thought'));
    pretend.say('Fine');
    pretend.end();
    const events = await reply.until();
    expect(events.at(-1)?.type).toBe('done');
    expect(thoughts(events)).toBe('');
    expect((await detail()).turns[0]!.activity).not.toHaveProperty('thinking');
    expect(stored()).not.toContain('Private thought');
  }
});

test('a summary is asked for from every Gemini that has one, also from those named without a number', () => {
  for (const model of ['gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-4-neon', 'gemini-helium', 'gemini-helium-latest', 'gemini-10-tree']) expect(summaryOptions('google', model)).toEqual({ google: { thinkingConfig: { includeThoughts: true } } });
  for (const model of ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemma-3']) expect(summaryOptions('google', model)).toBeUndefined();
});

test('a cloud model shows only the summary its provider returns, and only when thinking is on', async () => {
  for (const mode of ['summary', 'standard']) {
    const pretend = wire('openai');
    const { send, detail } = await open('openai', () => pretend.response());
    const reply = await send(mode);
    pretend.raw({ type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } });
    for (const event of [...summaryPart(0, ['Read ', 'the notes']), ...summaryPart(1, ['Compared them'])]) pretend.raw(event);
    if (mode === 'summary') await reply.until((events) => thoughts(events).includes('notes'));
    pretend.raw({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 't' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'm' } });
    pretend.say('Done');
    pretend.end();
    const events = await reply.until();
    expect(events.at(-1)?.type).toBe('done');
    expect(thoughts(events)).toBe(mode === 'summary' ? 'Read the notes\n\nCompared them' : '');
    const { activity } = (await detail()).turns[0]!;
    if (mode === 'summary') expect(activity?.thinking).toMatchObject({ text: 'Read the notes\n\nCompared them', kind: 'summary' });
    else expect(activity).not.toHaveProperty('thinking');
  }
});

describe('how much a model is asked to think', () => {
  const wish = ({ generationConfig, reasoning, output_config }: any) => generationConfig?.thinkingConfig ?? reasoning ?? output_config;
  test.each([['google', { thinkingLevel: 'low' }], ['openai', { effort: 'low' }], ['anthropic', { effort: 'low' }], ['tuturuuu-ai', undefined]])('is little in Standard and its own measure in Thinking and Research (%s)', async (provider, little) => {
    const { app, calls, send } = await open(provider, () => Response.json(WIRE[provider]!.whole('Yes')));
    // Only answers count here. Asking whether a message wants a change is a request of its own.
    app.store.setSetting(CHANGES_SETTING, 'false');
    await (await send('standard')).until();
    await (await send('summary')).until();
    await (await send('research')).until();
    // Research asks twice, for its plan and for the answer.
    const [standard, ...others] = calls.map(({ body }) => wish(body));
    expect(others).toHaveLength(3);
    expect(standard).toEqual(little);
    expect(JSON.stringify(others)).not.toMatch(/low|effort|Level/);
  });

  test('is left alone where asking would mean more thought, or a refusal', () => {
    for (const [provider, model] of [['google', 'gemini-3.5-flash-lite'], ['google', 'gemini-2.5-flash-lite'], ['google', 'gemini-2.0-flash'], ['openai', 'gpt-5.1'], ['openai', 'gpt-5.2'], ['openai', 'gpt-5.4-mini'], ['openai', 'gpt-5.5-pro'],
      ['openai', 'gpt-4.1'], ['anthropic', 'claude-haiku-4-5'], ['anthropic', 'claude-sonnet-4-5-20250929'], ['anthropic', 'claude-opus-4-20250514'], ['anthropic', 'claude-3-7-sonnet-latest'], ['tuturuuu-ai', 'google/gemini-helium']] as const) expect([model, quickAnswer(provider, model)]).toEqual([model, undefined]);
    for (const model of ['gemini-helium', 'gemini-4-neon', 'gemini-3.8-flash']) expect(quickAnswer('google', model)).toEqual({ google: { thinkingConfig: { thinkingLevel: 'low' } } });
    for (const model of ['gpt-5', 'gpt-5.1-codex', 'gpt-5.5', 'gpt-5.6-sol', 'gpt-6-luna']) expect(quickAnswer('openai', model)).toEqual({ openai: { reasoningEffort: 'low', reasoningSummary: null } });
    for (const model of ['claude-opus-4-5-20251101', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-fable-5']) expect(quickAnswer('anthropic', model)).toEqual({ anthropic: { effort: 'low' } });
  });
});

test('a model that begins to think is noticed at once, also when it shows none of it', async () => {
  const begins = {
    openai: [{ type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } }, { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } }],
    anthropic: [WIRE.anthropic!.start[0], { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
  };
  for (const [provider, events] of Object.entries(begins)) {
    const pretend = wire(provider);
    const { send } = await open(provider, () => pretend.response());
    const reply = await send();
    for (const event of events) pretend.raw(event);
    // It waits here for ever if only a word counts.
    const seen = await reply.until((all) => all.some(({ type }) => type === 'read'));
    expect(seen.filter(({ type }) => type === 'read' || type === 'delta' || type === 'thinking').map(({ type }) => type)).toEqual(['read']);
    await reply.stop();
  }
});

test('raw thoughts of a cloud model are never relayed', async () => {
  const pretend = wire('anthropic');
  const { send, stored } = await open('anthropic', () => pretend.response());
  const reply = await send('summary');
  pretend.raw(WIRE.anthropic!.start[0]);
  pretend.raw({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  pretend.raw({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Raw cloud thought ' } });
  pretend.raw({ type: 'content_block_stop', index: 0 });
  pretend.raw({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
  pretend.raw({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Fine' } });
  pretend.raw({ type: 'content_block_stop', index: 1 });
  pretend.raw({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } });
  pretend.raw({ type: 'message_stop' });
  pretend.close();
  const events = await reply.until();
  expect(events.at(-1)?.type).toBe('done');
  expect(JSON.stringify(events) + stored()).not.toContain('Raw cloud thought');
});

test('a key in a summary, split over two pieces, never gets out and the answer goes on', async () => {
  for (const at of [1, 12, 30]) {
    const pretend = wire('openai');
    const { key, send, detail, stored } = await open('openai', () => pretend.response());
    const reply = await send('summary');
    pretend.raw({ type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } });
    for (const event of summaryPart(0, ['Uses ', key.slice(0, at), key.slice(at), ' for this'])) pretend.raw(event);
    pretend.raw({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 't' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'm' } });
    pretend.say('Done');
    pretend.end();
    const events = await reply.until();
    expect(events.at(-1)?.type).toBe('done');
    expect(thoughts(events).trim()).toBe('Uses');
    expect((await detail()).turns[0]!.answer).toBe('Done');
    expect(JSON.stringify(events) + stored()).not.toContain(key.slice(0, 20));
  }
});
