import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import {
  type Engine,
  type Session,
  startEngine,
} from '../src/main/lumen/engine.ts';
import {
  type FilesGo,
  readsOf,
  receiversOf,
} from '../src/shared/chat-files.ts';
import { aChatApp } from './chat-help.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

/** Only the model is a stand-in. The real service stores the conversation. `heard` gets what the model was sent. */
async function modelForHistory(t: TestContext, heard: string[] = []) {
  const model = 'small:latest';
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const json = (value: unknown) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(value));
    };
    switch (request.url) {
      case '/api/tags':
        return json({ models: [{ name: model, model, size: 5 }] });
      case '/api/ps':
        return json({ models: [] });
      // As Ollama says it of a file here. Offline, the engine sends nothing without it.
      case '/api/show':
        return json({
          capabilities: ['completion'],
          details: { format: 'gguf' },
        });
      case '/api/generate':
        return json({ done: true });
      case '/v1/chat/completions': {
        heard.push(body);
        const answer = { role: 'assistant', content: 'At noon.' };
        const completion = (object: string, choice: object) => ({
          id: 'bread',
          created: 1,
          model,
          object,
          choices: [{ index: 0, ...choice }],
        });
        if (!JSON.parse(body).stream)
          return json(
            completion('chat.completion', {
              message: answer,
              finish_reason: 'stop',
            })
          );
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [
          { delta: answer, finish_reason: null },
          { delta: {}, finish_reason: 'stop' },
        ]) {
          const chunk = completion('chat.completion.chunk', choice);
          response.write('data: ' + JSON.stringify(chunk) + '\n\n');
        }
        response.end('data: [DONE]\n\n');
        return;
      }
      default:
        response.writeHead(404);
        response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return 'http://127.0.0.1:' + port + '/v1';
}

async function coldChat(t: TestContext, folder: string) {
  let engine: Engine | undefined;
  let session: Session | null = null;
  const app = await aChatApp(t, {
    engine: () => session,
    async start() {
      assert.ok(REAL_ENGINE);
      engine = await startEngine({
        folder,
        program: REAL_ENGINE,
        keychain: false,
        offline: true,
      });
      session = await engine.ready;
      return true;
    },
  });
  const value = async <T>(name: string, values: object = {}): Promise<T> => {
    const reply = await app.call(name, values);
    assert.ok(reply && 'value' in reply, name + ' was refused');
    assert.ok(session);
    const serialized = JSON.stringify(reply);
    assert.ok(!serialized.includes(session.secret), 'no token on the page');
    assert.ok(!serialized.includes(session.origin), 'no engine URL');
    return reply.value as T;
  };
  return {
    value,
    click: () => {
      app.now.clicks = 1;
    },
    async useModel(baseURL: string) {
      assert.ok(session);
      const path = '/api/local-providers/ollama';
      const response = await fetch(session.origin + path, {
        method: 'PUT',
        headers: {
          'x-lumen-token': session.secret,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ baseURL }),
      });
      assert.equal(response.status, 200);
      await response.body?.cancel();
    },
    close: async () => {
      await engine?.stop();
      await engine?.gone;
    },
  };
}

type Saved = { id: string; title: string };
type Detail = {
  thread: Saved;
  turns: {
    id: string;
    question: string;
    answer: string;
    files?: { id: string; title: string }[];
  }[];
  seen: string;
};

test(
  'real engine: native Chat lists and opens a saved answer after restart',
  {
    skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
    timeout: 300_000,
  },
  async (t) => {
    const folder = aFolder(t);
    const address = await modelForHistory(t);
    const first = await coldChat(t, folder);
    const question = 'When is the bread ready?';
    const title = 'Bread for the fair';
    let chat: string;
    try {
      assert.deepEqual(await first.value('chats'), []);
      await first.useModel(address);
      first.click();
      const { models } = await first.value<{
        models: { provider: string; model: string; place: string }[];
      }>('models');
      const local = models.find((item) => item.provider === 'ollama');
      assert.equal(local?.place, 'device');
      chat = (await first.value<Saved>('newChat')).id;
      const { seen } = await first.value<Detail>('chat', { chat });
      first.click();
      const { run } = await first.value<{ run: string }>('ask', {
        chat,
        seen,
        question,
        locale: 'en',
        provider: 'ollama',
        model: 'small:latest',
        place: 'device',
        search: 'device',
      });
      let far = { change: 0, state: 'waiting' };
      while (far.state === 'waiting' || far.state === 'writing')
        far = await first.value('next', { run, after: far.change });
      assert.equal(far.state, 'done');
      await first.value('seenAnswer', { chat });
      await first.value('label', { chat, title });
    } finally {
      await first.close();
    }

    const reopened = await coldChat(t, folder);
    try {
      const list = await reopened.value<Saved[]>('chats');
      assert.deepEqual(
        list.map((row) => row.id),
        [chat]
      );
      assert.equal(list[0]?.title, title);
      const result = await reopened.value<Detail>('chat', { chat });
      assert.equal(result.thread.id, chat);
      assert.equal(result.turns.length, 1);
      assert.equal(result.turns[0]?.question, question);
      assert.match(result.turns[0]?.answer ?? '', /At noon\./);
    } finally {
      await reopened.close();
    }
  }
);

test(
  'real engine: files are kept, read by the model here and shown with their question, also when it is asked again',
  {
    skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
    timeout: 300_000,
  },
  async (t) => {
    const heard: string[] = [];
    const address = await modelForHistory(t, heard);
    const app = await coldChat(t, aFolder(t));
    try {
      await app.value('chats');
      await app.useModel(address);
      const [here] =
        await app.value<{ model: string; place: string }[]>('modelsHere');
      assert.deepEqual([here?.model, here?.place], ['small:latest', 'device']);
      const goes = await app.value<FilesGo>('filesGo', {
        files: ['document'],
        provider: 'ollama',
        model: 'small:latest',
      });
      assert.deepEqual([goes.receivers, readsOf(goes, 0)], [[], 'whole']);
      const file = {
        name: 'Seeds.csv',
        as: 'document',
        bytes: new TextEncoder().encode('name,count\nquokkabean,41\n'),
      };
      const picked = {
        provider: 'ollama',
        model: 'small:latest',
        place: 'device',
      };
      const question = 'How many seeds are there?';
      const follow = async (run: string) => {
        let far = { change: 0, state: 'waiting' };
        while (far.state === 'waiting' || far.state === 'writing')
          far = await app.value('next', { run, after: far.change });
        assert.equal(far.state, 'done');
      };
      app.click();
      const { chat, run } = await app.value<{ chat: string; run: string }>(
        'ask',
        {
          first: true,
          question,
          locale: 'en',
          picked,
          files: { list: [file], who: receiversOf(goes), reads: ['whole'] },
        }
      );
      assert.ok(run);
      await follow(run);
      assert.ok(heard.some((body) => body.includes('quokkabean')));
      const open = await app.value<Detail>('chat', { chat });
      const [turn] = open.turns;
      assert.deepEqual(
        turn?.files?.map(({ title }) => title),
        ['Seeds']
      );
      heard.length = 0;
      app.click();
      const again = await app.value<{ run: string }>('ask', {
        resolve: true,
        chat,
        seen: open.seen,
        question: `${question} Count them.`,
        locale: 'en',
        picked,
        replace: turn?.id,
      });
      await follow(again.run);
      assert.ok(heard.some((body) => body.includes('quokkabean')));
      const after = await app.value<Detail>('chat', { chat });
      assert.equal(after.turns.length, 1);
      assert.equal(after.turns[0]?.files?.length, 1);
    } finally {
      await app.close();
    }
  }
);
