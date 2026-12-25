import { afterEach, describe, expect, test } from 'bun:test';
import { LumenError } from '../src/errors';
import { llmGenerators } from '../src/llm/generator';
import { closeAll, has, open, PROVIDERS, settled, wire, WIRE } from './fixtures/answer-wire';

afterEach(closeAll);

/** The most a request lets the model write, in each provider's own words. */
function limit(body: Record<string, unknown>) {
  const google = body.generationConfig as { maxOutputTokens?: number } | undefined;
  return body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens ?? google?.maxOutputTokens;
}

/** How each provider ends an answer that its own filter broke off. */
const FILTERED: Record<string, unknown[]> = {
  openai: [{ type: 'response.incomplete', response: { incomplete_details: { reason: 'content_filter' }, usage: { input_tokens: 10, output_tokens: 5 } } }],
  anthropic: [{ type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 5 } }, { type: 'message_stop' }],
  google: [{ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'SAFETY' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }],
  'tuturuuu-ai': [{ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }] },
    { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }],
};

const servers: { stop: (force: boolean) => unknown }[] = [];
afterEach(() => { while (servers.length) servers.pop()!.stop(true); });

/** A pretend provider behind a real connection, which only ends when its request is cancelled. The key is not sent to it. */
function connected(type: string, write: (send: (text: string) => void, close: () => void) => unknown) {
  const seen = { left: false };
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: (request) => {
    request.signal.addEventListener('abort', () => { seen.left = true; });
    return new Response(new ReadableStream<Uint8Array>({ start: async (controller) => {
      await write((text) => controller.enqueue(new TextEncoder().encode(text)), () => controller.close());
    } }), { headers: { 'content-type': type } });
  } });
  servers.push(server);
  return { seen, reply: (init: RequestInit) => fetch(`http://127.0.0.1:${server.port}`, { method: 'POST', body: init.body, signal: init.signal }) };
}
/** The cost that stands beside an error: what Usage has for this one answer, or that nobody can say it. */
const cost = (app: Awaited<ReturnType<typeof open>>['app'], known: boolean) => {
  const { paid } = app.db.query<{ paid: number | null }, []>('SELECT cost_nanos / 1e9 AS paid FROM ai_usage').get()!;
  if (known) expect(paid).toBeGreaterThan(0);
  else expect(paid).toBeNull();
  return { costUsd: known ? expect.closeTo(paid!, 9) : null };
};
const lines = (events: unknown[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

describe.each(PROVIDERS)('%s', (provider) => {
  test('shows an answer while it is written, then saves it with its records and cost', async () => {
    const pretend = wire(provider);
    const { calls, send, usage, detail } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    for (const char of 'The willow ') { pretend.say(char); await Bun.sleep(1); }
    const begun = (await reply.until(has('willow '))).map(({ type }) => type).filter((type) => type !== 'step' && type !== 'now');
    expect(reply.said()).toBe('The willow ');
    // The model has the question before its first word, and that is said once.
    expect(begun.indexOf('read')).toBe(0);
    expect(begun.lastIndexOf('read')).toBe(0);
    expect((await detail()).turns).toHaveLength(0);
    for (const char of '[1] is a tree') pretend.say(char);
    pretend.end();
    const last = (await reply.until()).at(-1)!;
    expect(last.type).toBe('done');
    expect(reply.said()).toBe('The willow [1] is a tree');
    const [turn] = (await detail()).turns;
    expect(turn).toMatchObject({ answer: 'The willow [1] is a tree', sources: [{ title: 'Willow' }], usage: { inputTokens: 10, outputTokens: 5 } });
    expect(turn!.activity?.speed?.startMs).toBeNumber();
    expect(turn!.activity!.speed!.wordMs!).toBeLessThan(turn!.activity!.speed!.totalMs);
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: null }]);
  });

  test('stops at a key split over two pieces, although the provider would go on', async () => {
    for (const at of [1, 9, 25, 40]) {
      const pretend = wire(provider);
      const { calls, key, send, usage, stored, detail } = await open(provider, () => pretend.response());
      const reply = await send();
      pretend.start();
      pretend.say('Your key: ' + key.slice(0, at));
      await reply.until(has('key: '));
      pretend.say(key.slice(at));
      const events = await reply.until();
      expect(events.at(-1)).toEqual({ type: 'error', code: 'provider_key_echoed' });
      expect(reply.said()).toBe('Your key: ');
      expect((await detail()).turns).toHaveLength(0);
      const everything = JSON.stringify(events) + stored();
      for (const form of [key, key.slice(0, 20), encodeURIComponent(key), Buffer.from(key).toString('base64').slice(0, 24)]) expect(everything).not.toContain(form);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(usage()).toEqual([{ input: WIRE[provider]!.asked, output: null, error: 'provider_key_echoed' }]);
    }
  }, 20_000);

  test.each(['fail', 'close'] as const)('keeps what was shown, counts once and does not ask again after a connection that ends early (%s)', async (how) => {
    const pretend = wire(provider);
    const { app, calls, send, usage, detail, stored } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    pretend.say('Half an ans');
    await reply.until(has('an '));
    pretend[how]();
    expect((await reply.until()).at(-1)).toEqual({ type: 'error', code: 'provider_error', spent: cost(app, false) });
    expect(reply.said()).toBe('Half an ');
    expect((await detail()).turns).toHaveLength(0);
    expect(stored()).not.toContain('private text');
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: WIRE[provider]!.asked, output: null, error: 'provider_error' }]);
  });

  test('Stop ends the paid call, counts it and lets the next question run', async () => {
    const first = wire(provider);
    const second = wire(provider);
    const { calls, send, usage } = await open(provider, (_, call) => (call === 1 ? first : second).response());
    const reply = await send();
    first.start();
    first.say('Some words ');
    await reply.until(has('words '));
    await reply.stop();
    await settled(() => usage().length > 0);
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(usage()).toEqual([{ input: WIRE[provider]!.asked, output: null, error: 'provider_timeout' }]);
    const again = await send();
    second.start();
    second.say('Fine');
    second.end();
    expect((await again.until()).at(-1)?.type).toBe('done');
    expect(calls).toHaveLength(2);
  });

  test('uses an ordinary reply sent instead of a stream, without paying twice', async () => {
    const { calls, send, usage } = await open(provider, () => Response.json(WIRE[provider]!.whole('Whole [1]')));
    const last = (await (await send()).until()).at(-1)!;
    expect(last).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Whole [1]' }] } });
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: null }]);
  });

  test.each([0, 200])('reads an ordinary reply over a real connection, the rest of it after %d ms', async (wait) => {
    const whole = JSON.stringify(WIRE[provider]!.whole('Whole [1]'));
    const { reply } = connected('application/json', async (send, close) => {
      send(whole.slice(0, 5));
      if (wait) await Bun.sleep(wait);
      send(whole.slice(5));
      close();
    });
    const { calls, send, usage } = await open(provider, reply);
    expect((await (await send()).until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Whole [1]' }] } });
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: null }]);
  });

  test('Stop also ends an ordinary reply that is still being read', async () => {
    const { reply, seen } = connected('application/json', (send) => send('{"half":'));
    const { calls, send, usage, detail } = await open(provider, reply);
    const asked = await send();
    await settled(() => calls.length > 0);
    await Bun.sleep(100);
    await asked.stop();
    await settled(() => seen.left && usage().length > 0);
    expect(seen.left).toBe(true);
    expect(usage()).toEqual([{ input: null, output: null, error: 'provider_timeout' }]);
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  test('a finished answer does not wait for the server to close the connection', async () => {
    const { start, text, end } = WIRE[provider]!;
    const { reply, seen } = connected('text/event-stream', async (send) => {
      send(lines([...start, text('It is a willow')]));
      // Each part of the ending may come late, the token counts last.
      for (const event of end) { await Bun.sleep(50); send(lines([event])); }
    });
    const { calls, send, usage } = await open(provider, reply);
    const began = performance.now();
    expect((await (await send()).until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'It is a willow' }] } });
    expect(performance.now() - began).toBeLessThan(20_000);
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: null }]);
    await settled(() => seen.left);
    expect(seen.left).toBe(true);
  }, 30_000);

  test('asks once more without streaming only when streaming itself was refused', async () => {
    const { calls, send, usage } = await open(provider, (_, call) => call === 1 ? new Response('private', { status: 501 }) : Response.json(WIRE[provider]!.whole('Whole')));
    expect((await (await send()).until()).at(-1)).toMatchObject({ type: 'done' });
    expect(calls).toHaveLength(2);
    expect(usage()).toHaveLength(1);
    for (const status of [401, 429, 500]) {
      const failing = await open(provider, () => Response.json({ error: { message: 'private', param: 'model' } }, { status }));
      expect((await (await failing.send()).until()).at(-1)?.type).toBe('error');
      expect(failing.calls).toHaveLength(1);
      expect(failing.stored()).not.toContain('private');
    }
  });

  test('a model that refuses the longer reply is asked plainly, once, and still answers piece by piece', async () => {
    const pretend = wire(provider);
    const refusal = () => Response.json({ error: { message: 'private', param: 'max_tokens' } }, { status: 400 });
    const opened = await open(provider, (_, call) => call === 1 ? refusal() : pretend.response());
    const reply = await opened.send();
    pretend.start();
    pretend.say('Plain ');
    await reply.until(has('Plain '));
    pretend.say('answer');
    pretend.end();
    expect((await reply.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Plain answer' }] } });
    const room = opened.calls.map(({ body }) => limit(body));
    expect(room).toEqual([20_000, 4_000]);
    expect(opened.usage()).toEqual([{ input: 10, output: 5, error: null }]);
    const failing = await open(provider, refusal);
    expect((await (await failing.send()).until()).at(-1)).toEqual({ type: 'error', code: 'provider_rejected' });
    expect(failing.calls).toHaveLength(2);
    expect(failing.usage()).toHaveLength(1);
    expect(failing.stored()).not.toContain('private');
  });

  test('an answer without words is a failure in Usage, with its cost', async () => {
    const pretend = wire(provider);
    const { app, calls, send, usage, detail } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    pretend.end();
    const ended = (await reply.until()).at(-1);
    const { paid } = app.db.query<{ paid: number }, []>('SELECT sum(cost_nanos) / 1e9 AS paid FROM ai_usage').get()!;
    expect(paid).toBeGreaterThan(0);
    expect(ended).toEqual({ type: 'error', code: 'generation_empty', spent: { costUsd: expect.closeTo(paid, 9) } });
    expect(usage()).toEqual([{ input: 10, output: 5, error: 'generation_empty' }]);
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  test('an answer the provider\'s filter broke off is shown as a failure, not saved as whole', async () => {
    const pretend = wire(provider);
    const { app, calls, send, usage, detail } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    pretend.say('Half of an answer');
    for (const event of FILTERED[provider]!) pretend.raw(event);
    pretend.close();
    expect((await reply.until()).at(-1)).toEqual({ type: 'error', code: 'provider_filtered', spent: cost(app, true) });
    expect(reply.said()).toBe('Half of an answer');
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: 'provider_filtered' }]);
  });

  test('a long answer is shown as far as it is saved, and a key after that still stops it', async () => {
    const words = 'Lá thư số một nằm ở đây. '.repeat(1_000);
    for (const leaks of [false, true]) {
      const pretend = wire(provider);
      const { key, send, detail, stored } = await open(provider, () => pretend.response());
      const reply = await send();
      pretend.start();
      for (let at = 0; at < words.length; at += 50) pretend.say(words.slice(at, at + 50));
      if (leaks) pretend.say(`${key} `);
      pretend.end();
      const last = (await reply.until()).at(-1)!;
      expect(reply.said().length).toBeGreaterThan(19_900);
      expect(words.slice(0, 20_000)).toStartWith(reply.said());
      const { turns } = await detail();
      if (leaks) expect([last, turns]).toEqual([{ type: 'error', code: 'provider_key_echoed' }, []]);
      else expect(turns[0]!.answer).toBe(words.slice(0, 20_000));
      expect(stored()).not.toContain(key);
    }
  }, 20_000);

  test('no further request goes out once the model is no longer the chosen one, but a reply that is here is read', async () => {
    const { app } = await open(provider, () => new Response());
    for (const onDelta of [undefined, () => {}]) {
      for (const [first, sent] of [[Response.json({}, { status: 400 }), 1], [Response.json(WIRE[provider]!.whole('Whole')), 1]] as const) {
        let calls = 0;
        const run = await llmGenerators(app.secrets, async () => { calls += 1; return first; }).find(({ id }) => id === provider)!.prepareText!(WIRE[provider]!.model);
        const still = () => { if (calls) throw new LumenError('suggest_model_changed', 409); };
        const result = run({ system: 's', messages: [{ role: 'user', content: 'q' }], signal: AbortSignal.timeout(20_000), still, onDelta });
        if (first.status === 400) await expect(result).rejects.toMatchObject({ code: 'reply_stopped' });
        else expect(await result).toBe('Whole');
        expect(calls).toBe(sent);
      }
    }
  });

  test('a whole reply that holds the key is still refused', async () => {
    let key = '';
    const opened = await open(provider, () => Response.json(WIRE[provider]!.whole(`Key ${key}`)));
    key = opened.key;
    expect(await (await opened.send()).until()).toContainEqual({ type: 'error', code: 'provider_key_echoed' });
    expect(opened.stored()).not.toContain(key);
  });
});

test('an answer that ran out of room is kept when words were shown, and is its own failure when none were', async () => {
  for (const words of ['Half an answer', '']) {
    const pretend = wire('google');
    const { app, calls, send, usage, detail } = await open('google', () => pretend.response());
    const reply = await send();
    if (words) pretend.say(words);
    pretend.raw({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 4_000, totalTokenCount: 4_010 } });
    pretend.close();
    const last = (await reply.until()).at(-1);
    if (words) expect(last).toMatchObject({ type: 'done', detail: { turns: [{ answer: words }] } });
    else expect(last).toEqual({ type: 'error', code: 'model_output_limit', spent: cost(app, true) });
    expect((await detail()).turns).toHaveLength(words ? 1 : 0);
    expect(usage()).toEqual([{ input: 10, output: 4_000, error: words ? null : 'model_output_limit' }]);
    expect(calls).toHaveLength(1);
  }
});

test('words that still come after a finish reason are part of the answer', async () => {
  const pretend = wire('google');
  const { send } = await open('google', () => pretend.response());
  const reply = await send();
  const early = (text: string) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
  // Together longer than the quiet time, each pause shorter.
  for (const word of ['It ', 'is ', 'a ', 'willow']) { pretend.raw(early(word)); await Bun.sleep(700); }
  pretend.close();
  expect((await reply.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'It is a willow' }] } });
}, 30_000);

test('a model that declines in its own words has answered', async () => {
  const pretend = wire('openai');
  const { send } = await open('openai', () => pretend.response());
  const reply = await send();
  pretend.start();
  pretend.raw({ type: 'response.refusal.delta', item_id: 'm', output_index: 0, content_index: 0, delta: 'I cannot help with that.' });
  pretend.end();
  expect((await reply.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'I cannot help with that.' }] } });
});

test('a whole reply the filter broke off is a failure too', async () => {
  const { app, send, detail } = await open('google', () => Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: 'Half of' }] }, finishReason: 'SAFETY' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }));
  expect((await (await send()).until()).at(-1)).toEqual({ type: 'error', code: 'provider_filtered', spent: cost(app, true) });
  expect((await detail()).turns).toHaveLength(0);
});

test('an answer that ended for another reason the provider names is a failure, streamed and whole', async () => {
  const google = (finishReason: string, text: string) => ({ candidates: [{ content: { role: 'model', parts: text ? [{ text }] : [] }, finishReason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
  const incomplete = { type: 'response.incomplete', response: { incomplete_details: { reason: 'something_new' }, usage: { input_tokens: 10, output_tokens: 5 } } };
  for (const [provider, ending] of [['google', google('OTHER', '')], ['google', google('LANGUAGE', '')], ['openai', incomplete]] as const) {
    const pretend = wire(provider);
    const { app, calls, send, usage, detail } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    pretend.say('Half of an answer');
    pretend.raw(ending);
    pretend.close();
    expect((await reply.until()).at(-1)).toEqual({ type: 'error', code: 'provider_error', spent: cost(app, true) });
    expect(reply.said()).toBe('Half of an answer');
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: 'provider_error' }]);
  }
  for (const reason of ['OTHER', 'MALFORMED_FUNCTION_CALL']) {
    const { app, send, detail } = await open('google', () => Response.json(google(reason, 'Half of')));
    expect((await (await send()).until()).at(-1)).toEqual({ type: 'error', code: 'provider_error', spent: cost(app, true) });
    expect((await detail()).turns).toHaveLength(0);
  }
});

test('an ending in the own words of a model behind AI Studio is still an answer', async () => {
  const pretend = wire('tuturuuu-ai');
  const { send } = await open('tuturuuu-ai', () => pretend.response());
  const reply = await send();
  pretend.start();
  pretend.say('It is a willow');
  pretend.raw({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'eos' }] });
  pretend.close();
  expect((await reply.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'It is a willow' }] } });
});

for (const provider of ['tuturuuu-ai', 'ollama']) {
  const code = provider === 'ollama' ? 'local_stopped' : 'provider_error';
  /** A model on this computer costs nothing, so nothing is said about it. */
  const failed = (app: Parameters<typeof cost>[0], known: boolean) => ({ type: 'error' as const, code, ...(provider !== 'ollama' && { spent: cost(app, known) }) });
  const half = (finish_reason: string) => ({ ...WIRE[provider]!.whole('Half of an answer') as object, choices: [{ index: 0, message: { role: 'assistant', content: 'Half of an answer' }, finish_reason }] });

  test(`an answer that ends with the word error is a failure (${provider}, streamed)`, async () => {
    const pretend = wire(provider);
    const { app, calls, send, detail } = await open(provider, () => pretend.response());
    const reply = await send();
    pretend.start();
    pretend.say('Half of an answer');
    pretend.raw({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'error' }] });
    pretend.close();
    expect((await reply.until()).at(-1)).toEqual(failed(app, false));
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  test(`an answer that ends with the word error is a failure (${provider}, whole)`, async () => {
    const { app, calls, send, usage, detail } = await open(provider, () => Response.json(half('error')));
    expect((await (await send()).until()).at(-1)).toEqual(failed(app, true));
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(usage()).toEqual([{ input: 10, output: 5, error: code }]);
  });

  test(`an answer that ends with the word error is a failure (${provider}, asked again without streaming)`, async () => {
    const { app, calls, send, detail } = await open(provider, (_, call) => call === 1 ? new Response(null, { status: 405 }) : Response.json(half('error')));
    expect((await (await send()).until()).at(-1)).toEqual(failed(app, true));
    expect((await detail()).turns).toHaveLength(0);
    expect(calls).toHaveLength(2);
  });

  test(`a whole reply that ends in the ordinary way is still an answer (${provider})`, async () => {
    const { send } = await open(provider, () => Response.json(half('stop')));
    expect((await (await send()).until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Half of an answer' }] } });
  });
}

test('an answer Google continues in a second request is waited for', async () => {
  const [first, second] = [wire('google'), wire('google')];
  const { calls, send } = await open('google', (_, call) => (call === 1 ? first : second).response());
  const reply = await send();
  first.say('First half, ');
  first.raw({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'CONTINUATION', continuationToken: 't' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
  first.close();
  await settled(() => calls.length === 2);
  // Longer than the quiet time after an ending.
  await Bun.sleep(2_500);
  second.say('second half');
  second.end();
  expect((await reply.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'First half, second half' }] } });
}, 30_000);

test('a refusal whose text never ends is not waited for', async () => {
  const { reply } = connected('application/json', (send) => send('{"error":'));
  const pretend = wire('openai');
  const { calls, send } = await open('openai', async (init, call) => call === 1 ? new Response((await reply(init)).body, { status: 400 }) : pretend.response());
  const asked = await send();
  await Bun.sleep(100);
  pretend.start();
  pretend.say('Fine');
  pretend.end();
  expect((await asked.until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Fine' }] } });
  expect(calls).toHaveLength(2);
}, 30_000);

test('an error 400 inside a reply that began is not asked again', async () => {
  const pretend = wire('google');
  const { calls, send } = await open('google', () => pretend.response());
  const reply = await send();
  pretend.raw({ error: { code: 400, message: 'private', status: 'INVALID_ARGUMENT' } });
  expect((await reply.until()).at(-1)?.type).toBe('error');
  expect(calls).toHaveLength(1);
});

test('an account that may not stream a model still gets the whole answer', async () => {
  const { calls, send } = await open('openai', (_, call) => call === 1
    ? Response.json({ error: { message: 'Verify your organization', param: 'stream', code: 'unsupported_value' } }, { status: 400 })
    : Response.json(WIRE.openai!.whole('Whole')));
  expect((await (await send()).until()).at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Whole' }] } });
  expect(calls.map((call) => Boolean(call.body.stream))).toEqual([true, false]);
});

test('an error the provider sends in the middle of an answer ends it once, without its text', async () => {
  const pretend = wire('anthropic');
  const { calls, send, stored } = await open('anthropic', () => pretend.response());
  const reply = await send();
  pretend.start();
  pretend.say('Some words ');
  pretend.raw({ type: 'error', error: { type: 'overloaded_error', message: 'private text' } });
  const events = await reply.until();
  expect(events.at(-1)?.type).toBe('error');
  expect(JSON.stringify(events) + stored()).not.toContain('private text');
  expect(calls).toHaveLength(1);
});

test('a reasoning summary is still saved with a streamed answer, and dropped when it holds the key', async () => {
  for (const leaks of [false, true]) {
    const pretend = wire('openai');
    const { key, send, detail, stored } = await open('openai', () => pretend.response());
    const reply = await send('summary');
    pretend.raw({ type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } });
    pretend.raw({ type: 'response.reasoning_summary_part.added', item_id: 't', output_index: 0, summary_index: 0 });
    for (const delta of ['Looked at ', leaks ? key : 'the notes']) pretend.raw({ type: 'response.reasoning_summary_text.delta', item_id: 't', output_index: 0, summary_index: 0, delta });
    pretend.raw({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 't' } });
    pretend.raw({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'm' } });
    pretend.say('Done');
    pretend.end();
    const events = await reply.until();
    expect(events.at(-1)?.type).toBe('done');
    expect((await detail()).turns[0]!.activity?.summary).toBe(leaks ? undefined : 'Looked at the notes');
    expect(JSON.stringify(events) + stored()).not.toContain(key);
  }
});
