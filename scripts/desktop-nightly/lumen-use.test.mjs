import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { longAnswer } from './lumen-use.mjs';

test(
  'Lumen goes on with a long answer after the check has let go of it',
  {
    timeout: 20_000,
  },
  async (t) => {
    let model = '';
    let isDone = false;
    // As Lumen does it: what it sends back stays open until the model is done.
    const engine = createServer(async (request, response) => {
      let body = '';
      for await (const part of request) body += part;
      if (request.method === 'PUT') model = JSON.parse(body).baseURL;
      if (request.url !== '/api/chat/one/send')
        return response.end(JSON.stringify({ id: 'one' }));
      response.write('{"type":"start"}\n');
      const url = model.replace('/v1', '/api/chat');
      const answer = await fetch(url, {
        method: 'POST',
        body: '{"stream":true}',
      });
      await answer.text();
      isDone = true;
      response.end();
    });
    engine.listen(0, '127.0.0.1');
    await once(engine, 'listening');
    t.after(() => {
      engine.closeAllConnections();
      engine.close();
    });

    const origin = `http://127.0.0.1:${engine.address().port}`;
    const answer = await longAnswer({ origin, secret: 'made up' });
    assert.equal(answer.passed, true);
    assert.equal(answer.code, '200');
    assert.equal(isDone, false);
    await answer.end();
    assert.equal(isDone, true);
  }
);
