import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { ChatModel } from '../src/main/ai-models/chat-model.ts';
import { KeptKeys } from '../src/main/ai-models/kept-keys.ts';
import { openedProject } from '../src/main/ai-models/project.ts';
import { aiModelsTable } from '../src/main/ai-models/table.ts';
import { startEngine } from '../src/main/lumen/engine.ts';
import { aFolder, REAL_ENGINE, until } from './lumen-help.ts';

const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 240_000,
};
/** Opens nothing. It only makes the models of that service show up. */
const INVENTED = 'an-invented-key-that-opens-nothing-0123';

/** A model server on this Mac. It notes which model each request was for. */
async function aModel(t: TestContext) {
  const asked: string[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const { url } = request;
    const json = (value: object) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    const name = 'small:latest';
    if (url === '/api/tags')
      return json({ models: [{ name, model: name, size: 5 }] });
    if (url === '/api/ps') return json({ models: [] });
    // As Ollama says it of a file here. Offline, the engine sends nothing without it.
    if (url === '/api/show')
      return json({
        capabilities: ['completion'],
        details: { format: 'gguf' },
      });
    if (url === '/v1/chat/completions') asked.push(JSON.parse(body).model);
    // What it would say is of no interest here, only that it was asked.
    response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { asked, address: `http://127.0.0.1:${port}/v1` };
}

test(
  'real engine: a cloud model for Chat moves no work of its own',
  withReal,
  async (t) => {
    const engine = await startEngine({
      folder: aFolder(t),
      program: REAL_ENGINE ?? '',
      keychain: false,
      // As in the app: only then may a cloud model be asked at all.
      offline: false,
    });
    t.after(() => engine.stop());
    const session = await engine.ready;
    assert.ok(session.contract);
    const project = await openedProject(session);
    const send = (method: string, path: string, body?: object) =>
      fetch(session.origin + path, {
        method,
        headers: {
          'x-lumen-token': session.secret,
          'x-lumen-project': project,
          ...(body && { 'content-type': 'application/json' }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    const ask = async (method: string, path: string, body?: object) => {
      const answer = await send(method, path, body);
      assert.equal(answer.status, 200, `${method} ${path}`);
      return (await answer.json()) as any;
    };
    /** The app's own engine does nothing by itself, whatever is switched on. */
    const isPaused = (await ask('GET', '/api/meta')).background === false;
    t.diagnostic(isPaused ? 'works only when asked' : 'works by itself too');
    /** Tells that work something. A paused engine has no way to do so. */
    const tell = async (method: string, path: string, body?: object) => {
      const { status } = await send(method, path, body);
      assert.equal(status, isPaused ? 404 : 200, `${method} ${path}`);
    };
    // This engine may not touch the keychain, so the made-up key is in a file.
    await ask('PUT', '/api/key-store', { store: 'file' });
    await ask('POST', '/api/keys/openai/slots', {
      ...{ label: 'Made up', value: INVENTED },
    });

    const chat = new ChatModel(`${aFolder(t)}/chat-model.json`);
    const table = aiModelsTable({
      ...{ hasKeys: true, engine: () => session, start: async () => true },
      ...{ project: async () => project, chat, changed() {} },
      ...{ maySend: () => true, maySendKey: () => true, lockTurn: () => 0 },
      ...{ keyPlace: () => 'keychain', askKey: async () => null },
      ...{ askRemoval: async () => false, hasKeychain: async () => true },
      watchRemoval: async () => async () => true,
      kept: new KeptKeys(`${aFolder(t)}/key-list.json`),
    });
    const page = { project: null, isCurrent: () => true };
    const call = async (name: string, values: object = {}) => {
      const answer = await table.run(name, values, () => true, page);
      assert.ok(answer.ok);
      return answer.value as any;
    };
    const read = async () => (await call('models.state')).value;
    /** What decides which model works without a question. */
    const own = async () => {
      const { values } = await ask('GET', '/api/settings');
      const { usual } = await ask('GET', '/api/models/choices');
      const { settings, ai } = await ask('GET', '/api/mind/status');
      const { models, first, needsYes, state } = ai;
      return { values, usual, settings, models, first, needsYes, state };
    };

    const state = await read();
    // The engine says that it uses a file, so the page offers no new key.
    assert.equal(state.keys, 'file');
    assert.equal(state.isPaused, isPaused);
    assert.ok(!JSON.stringify(state).includes(INVENTED));
    const cloud = state.models.filter((one: any) => one.provider === 'openai');
    // Without the public list of models, the engine offers its usual one and
    // what is chosen already. This test needs no more, and no list.
    assert.ok(cloud.length > 0);
    const chosen = { provider: cloud[0].provider, model: cloud[0].model };
    const other = { provider: chosen.provider, model: 'a-made-up-model' };

    const set = (provider: string | null, model: string | null) =>
      ask('PUT', '/api/settings', {
        values: {
          'default.ask.provider': provider,
          'default.ask.model': model,
        },
      });
    // Background work is on, and nobody ever agreed to a service on the internet.
    // Lumen itself pauses, so that no made-up key goes anywhere.
    await tell('PUT', '/api/mind/settings', { running: false, ai: true });
    const cases = [
      ['no model so far', () => set(null, null)],
      ['another model of the same service', () => set('openai', other.model)],
    ] as const;
    for (const [name, prepare] of cases)
      await t.test(name, async () => {
        await prepare();
        const before = await own();
        assert.deepEqual(await call('models.choose', { chosen }), {
          value: null,
        });
        assert.deepEqual(chat.chosen, chosen);
        assert.deepEqual(await own(), before);
        await call('models.choose', { chosen: null });
        assert.deepEqual(await own(), before);
        assert.notEqual(before.state, 'ready');
      });

    await t.test(
      'only the model on this Mac is ever asked without a question',
      async (t) => {
        const near = await aModel(t);
        await ask('PUT', '/api/local-providers/ollama', {
          baseURL: near.address,
        });
        await set('ollama', 'small:latest');
        for (const text of [
          'Order flour for the bakery',
          'The oven is repaired on Monday',
        ])
          await tell('POST', '/api/mind/capture', { text, as: 'note' });
        await call('models.choose', { chosen });
        await tell('PUT', '/api/mind/settings', { running: true, ai: true });
        // From a paused one, nothing at all may be asked.
        await tell('POST', '/api/mind/run');
        const isAsked = await until(
          () => near.asked.length > 0,
          isPaused ? 10_000 : 60_000
        );
        assert.equal(Boolean(isAsked), !isPaused);
        const { ai } = await ask('GET', '/api/mind/status');
        assert.deepEqual([ai.provider, ai.first, ai.spent], ['ollama', [], 0]);
        await tell('PUT', '/api/mind/settings', { running: false, ai: false });
        assert.deepEqual(
          [...new Set(near.asked)],
          isPaused ? [] : ['small:latest']
        );
        assert.deepEqual(chat.chosen, chosen);
      }
    );

    await t.test(
      'off stays off until the person turns it on, and then without a model',
      async () => {
        await set('off', null);
        assert.equal((await read()).isOff, true);
        assert.deepEqual(await call('models.choose', { chosen }), {
          code: 'turned_off',
        });
        assert.deepEqual(await call('models.turnOn'), { value: null });
        const { isOff, jobs } = await read();
        assert.equal(isOff, false);
        assert.deepEqual(jobs, { ask: null, suggest: null, connect: null });
      }
    );

    await t.test('keys are used, renamed and removed', async () => {
      const [service] = (await read()).providers;
      const [key] = service.keys;
      const one = { provider: 'openai', id: key.id };
      assert.equal(service.active, key.id);
      assert.deepEqual(await call('keys.rename', { ...one, label: 'Oven' }), {
        value: null,
      });
      assert.equal((await read()).providers[0].keys[0].label, 'Oven');
      assert.deepEqual(await call('keys.remove', one), { code: 'cancelled' });
      assert.equal((await read()).providers[0].keys.length, 1);
    });
  }
);
