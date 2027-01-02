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
/** Not the address that Chat takes for this Mac, and yet nothing leaves it. */
const ELSEWHERE = 'http://127.0.0.2:9/v1';

/** A server on this computer with one model. It counts the questions. */
async function aModel(t: TestContext) {
  const heard = { questions: 0 };
  const server = createServer((request, response) => {
    const known: Record<string, unknown> = {
      '/api/tags': {
        models: [{ name: 'small:latest', model: 'small:latest', size: 5 }],
      },
      '/api/ps': { models: [] },
      '/api/show': { capabilities: ['completion'] },
    };
    const answer = known[request.url ?? ''];
    if (/chat|embed/.test(request.url ?? '')) heard.questions += 1;
    request.resume();
    response.writeHead(answer ? 200 : 404, {
      'content-type': 'application/json',
    });
    response.end(JSON.stringify(answer ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { heard, address: `http://127.0.0.1:${port}/v1` };
}

test('real engine: a search elsewhere needs a yes', withReal, async (t) => {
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
  const save = async (path: string, body: object) => {
    const { status } = await fetch(`${session.origin}${path}`, {
      method: 'PUT',
      headers: {
        'x-lumen-token': session.secret,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    assert.equal(status, 200, path);
  };
  await save('/api/local-providers/ollama', { baseURL: model.address });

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
  const search = async () => {
    now.clicks = 1;
    return (await value('models')).search;
  };
  // The way it comes, the search runs on this Mac.
  assert.deepEqual(await search(), { place: 'device' });

  await save('/api/settings', {
    values: { 'embeddings.provider': 'lmstudio', 'embeddings.model': 'words' },
  });
  await save('/api/local-providers/lmstudio', { baseURL: ELSEWHERE });
  assert.deepEqual(await search(), { place: 'network' });

  const { id: chat } = await value('newChat');
  const { seen } = await value('chat', { chat });
  now.button = 0;
  now.clicks = 1;
  const asked = await call('ask', {
    chat,
    question: 'When is the bread ready?',
    provider: 'ollama',
    model: 'small:latest',
    place: 'device',
    search: 'network',
    locale: 'en',
    seen,
  });
  assert.deepEqual(asked, { code: 'cancelled' });
  assert.equal(now.asked.length, 1);
  assert.match(now.asked[0]?.detail ?? '', /http:\/\/127\.0\.0\.2:9/);
  assert.equal(model.heard.questions, 0);
  assert.deepEqual((await value('chat', { chat })).turns, []);
});
