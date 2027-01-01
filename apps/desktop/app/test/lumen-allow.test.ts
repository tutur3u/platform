import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { allowWork } from '../src/main/local-models/allow.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { openOffline } from '../src/main/lumen/open-offline.ts';
import { set } from '../src/main/offline/gate.ts';

async function anEngine(t: TestContext) {
  const heard: string[] = [];
  const say = {
    ...{ status: 200, isLost: false },
    body: { offline: false } as object,
  };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    heard.push(`${request.method} ${request.url} ${text}`);
    // It heard this, and the app never learns that.
    if (say.isLost) return void request.socket.destroy();
    response.writeHead(say.status);
    response.end(JSON.stringify(say.body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const engine = { origin: `http://127.0.0.1:${port}`, secret: 'made-up' };
  const count = async (wanted: number) => {
    for (let i = 0; i < 200 && heard.length < wanted; i += 1)
      await new Promise((done) => setTimeout(done, 10));
    // The answer has to be there too, before anything else happens.
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(heard.length, wanted);
    return heard.at(-1);
  };
  return { count, engine, heard, say };
}
const work = (seconds: number) =>
  `POST /api/desktop/work {"seconds":${seconds}}`;

test('background work may run while the app is open and online, and not after', async (t) => {
  const { count, engine, heard } = await anEngine(t);
  t.after(() => {
    setLocked(false);
    set(false);
  });
  const stop = allowWork(() => engine, true);
  t.after(stop);
  assert.equal(await count(1), work(90));
  setLocked(true);
  assert.equal(await count(2), work(0));
  setLocked(false);
  assert.equal(await count(3), work(90));
  set(true);
  assert.equal(await count(4), work(0));
  set(false);
  assert.equal(await count(5), work(90));
  stop();
  setLocked(true);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(heard.length, 5);
});

test('a build without background work, or a locked app, says nothing', async (t) => {
  const { engine, heard } = await anEngine(t);
  allowWork(() => engine)();
  allowWork(() => engine, false);
  setLocked(true);
  t.after(() => setLocked(false));
  const stop = allowWork(() => engine, true);
  await new Promise((done) => setTimeout(done, 50));
  stop();
  assert.deepEqual(heard, []);
});

test('a stop that failed is said again at each look until it is confirmed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { count, engine, heard, say } = await anEngine(t);
  t.after(() => setLocked(false));
  let current: typeof engine | null = engine;
  t.after(allowWork(() => current, true));
  assert.equal(await count(1), work(90));
  say.status = 500;
  setLocked(true);
  assert.equal(await count(2), work(0));
  // The app may have no engine while it is locked. This one still heard it.
  current = null;
  t.mock.timers.tick(5_000);
  assert.equal(await count(3), work(0));
  say.isLost = true;
  t.mock.timers.tick(5_000);
  assert.equal(await count(4), work(0));
  Object.assign(say, { status: 200, isLost: false });
  t.mock.timers.tick(5_000);
  assert.equal(await count(5), work(0));
  t.mock.timers.tick(5_000);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(heard.length, 5);
});

test('an engine whose answer was lost is stopped as well', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { count, engine, heard, say } = await anEngine(t);
  t.after(() => setLocked(false));
  say.isLost = true;
  t.after(allowWork(() => engine, true));
  assert.equal(await count(1), work(90));
  say.isLost = false;
  setLocked(true);
  assert.equal(await count(2), work(0));
  t.mock.timers.tick(5_000);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(heard.length, 2);
});

test('only an engine with the switch is told that it may go online', async (t) => {
  const { engine, heard, say } = await anEngine(t);
  const { signal } = new AbortController();
  const both = { features: ['keys', 'offline-switch'] };
  await openOffline(engine, { features: ['keys'] }, false, signal);
  await openOffline(engine, both, true, signal);
  assert.deepEqual(heard, []);
  await openOffline(engine, both, false, signal);
  assert.deepEqual(heard, [
    'PUT /api/desktop/offline {"offline":false,"turn":1}',
  ]);
  say.body = { offline: true };
  await assert.rejects(openOffline(engine, both, false, signal));
  say.status = 409;
  await assert.rejects(openOffline(engine, both, false, signal));
});
