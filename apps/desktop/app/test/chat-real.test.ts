import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { startEngine } from '../src/main/lumen/engine.ts';
import { aChatApp } from './chat-help.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 240_000,
};

/** A model server on this computer that always says the same. */
async function aModel(t: TestContext) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      const json = (value: unknown) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      const { url } = request;
      if (url === '/api/tags')
        return json({
          models: [{ name: 'small:latest', model: 'small:latest', size: 5 }],
        });
      if (url === '/api/ps') return json({ models: [] });
      // As Ollama says it of a file here. Offline, the engine sends nothing without it.
      if (url === '/api/show')
        return json({
          capabilities: ['completion'],
          details: { format: 'gguf' },
        });
      if (url === '/api/generate') return json({ done: true });
      if (url !== '/v1/chat/completions') {
        response.writeHead(404);
        return void response.end();
      }
      asked.push(body);
      const message = { role: 'assistant', content: 'At noon.' };
      const of = (object: string, choice: object) => ({
        id: 'made-up',
        object,
        created: 1,
        model: 'small:latest',
        choices: [{ index: 0, ...choice }],
      });
      if (!JSON.parse(body).stream)
        return json(of('chat.completion', { message, finish_reason: 'stop' }));
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const choice of [
        { delta: message, finish_reason: null },
        { delta: {}, finish_reason: 'stop' },
      ])
        response.write(
          `data: ${JSON.stringify(of('chat.completion.chunk', choice))}\n\n`
        );
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { asked, address: `http://127.0.0.1:${port}/v1` };
}

test(
  'real engine: Chat reads, asks, names and deletes',
  withReal,
  async (t) => {
    const model = await aModel(t);
    const engine = await startEngine({
      folder: aFolder(t),
      program: REAL_ENGINE ?? '',
      keychain: false,
      offline: true,
    });
    t.after(() => engine.stop());
    const session = await engine.ready;
    assert.ok(session.contract);
    const set = await fetch(`${session.origin}/api/local-providers/ollama`, {
      method: 'PUT',
      headers: {
        'x-lumen-token': session.secret,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ baseURL: model.address }),
    });
    assert.equal(set.status, 200);

    const { now, call } = await aChatApp(t);
    now.engine = session;
    const value = async (name: string, values: object = {}) => {
      const answer = await call(name, values);
      assert.ok(
        answer && 'value' in answer,
        `${name}: ${JSON.stringify(answer)}`
      );
      return answer.value as any;
    };
    assert.deepEqual(await value('chats'), []);
    assert.deepEqual(await value('running'), []);
    now.clicks = 1;
    const { models, search } = await value('models');
    const mine = models.find((one: any) => one.provider === 'ollama');
    assert.deepEqual([mine?.model, mine?.place], ['small:latest', 'device']);

    const { id: chat } = await value('newChat');
    const { seen, turns } = await value('chat', { chat });
    assert.deepEqual(turns, []);
    now.clicks = 1;
    const { run } = await value('ask', {
      chat,
      question: 'When is the bread ready?',
      provider: mine.provider,
      model: mine.model,
      place: mine.place,
      search: search.place,
      locale: 'en',
      seen,
    });
    let far = { change: 0, state: 'waiting' };
    while (far.state === 'waiting' || far.state === 'writing')
      far = await value('next', { run, after: far.change });
    assert.equal(far.state, 'done', JSON.stringify(far));
    assert.equal(model.asked.length > 0, true);
    const after = await value('chat', { chat });
    assert.equal(after.turns.length, 1);
    assert.match(after.turns[0].answer, /At noon\./);
    assert.notEqual(after.seen, seen);

    // What the page showed before is old now, so nothing is sent.
    const before = model.asked.length;
    now.clicks = 1;
    const old = {
      provider: mine.provider,
      model: mine.model,
      place: mine.place,
    };
    const stale = {
      chat,
      question: 'And now?',
      search: search.place,
      locale: 'en',
      seen,
    };
    assert.deepEqual(await call('ask', { ...old, ...stale }), {
      code: 'stale',
    });
    assert.equal(model.asked.length, before);

    await value('seenAnswer', { chat });
    assert.equal(
      (await value('label', { chat, title: 'Bread' })).title,
      'Bread'
    );
    assert.deepEqual(
      (await value('chats', { q: 'Bread' })).map((one: any) => one.id),
      [chat]
    );
    now.clicks = 1;
    await value('deleteChat', { chat });
    assert.deepEqual(await value('chats'), []);
  }
);
