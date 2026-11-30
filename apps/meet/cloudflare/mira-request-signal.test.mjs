import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const miniflareRequire = createRequire(wranglerRequire.resolve('miniflare'));
const { default: workerd } = miniflareRequire('workerd');

test('Meet Worker observes real socket disconnects before and after opening a response', async () => {
  const config = await readFile(
    new URL('../void.config.ts', import.meta.url),
    'utf8'
  );
  const date = config.match(/compatibility_date: '([^']+)'/)?.[1];
  const flags = Array.from(
    config
      .match(/compatibility_flags: \[([^\]]+)\]/)?.[1]
      .matchAll(/'([^']+)'/g) ?? [],
    ([, flag]) => flag
  );
  assert.ok(date);
  assert.ok(flags.includes('enable_request_signal'));
  const fixture = await mkdtemp(join(tmpdir(), 'meet-request-signal-'));
  await writeFile(
    join(fixture, 'worker.mjs'),
    `
    let started = 0;
    let settled = 0;
    export default {
      async fetch(request, _env, ctx) {
        const path = new URL(request.url).pathname;
        if (path === '/state') return Response.json({ started, settled });
        started++;
        let disconnected;
        const cancelled = new Promise(resolve => {
          disconnected = resolve;
          request.signal.addEventListener('abort', resolve, { once: true });
        }).then(() => { settled++; });
        const deadline = new Promise(resolve => setTimeout(resolve, 4000));
        const completion = Promise.race([cancelled, deadline]);
        ctx.waitUntil(completion);
        if (path === '/stream') {
          return new Response(new ReadableStream({
            start(controller) { controller.enqueue(new TextEncoder().encode('started')); },
            cancel() { disconnected(); },
            async pull(controller) {
              await new Promise(resolve => setTimeout(resolve, 30));
              if (request.signal.aborted) controller.close();
              else controller.enqueue(new TextEncoder().encode('tick'));
            }
          }));
        }
        await completion;
        return Response.json({ aborted: request.signal.aborted });
      }
    };
  `
  );
  await writeFile(
    join(fixture, 'worker.capnp'),
    `
    using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [(name = "app", worker = (
        modules = [(name = "worker.mjs", esModule = embed "worker.mjs")],
        compatibilityDate = ${JSON.stringify(date)},
        compatibilityFlags = ${JSON.stringify(flags)}
      ))],
      sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "app")]
    );
  `
  );
  const worker = spawn(workerd, ['serve', 'worker.capnp', '--control-fd=3'], {
    cwd: fixture,
    stdio: ['ignore', 'inherit', 'inherit', 'pipe'],
  });
  const exited = once(worker, 'exit');
  const lines = createInterface({ input: worker.stdio[3] });
  const clients = [];
  try {
    const [line] = await Promise.race([
      once(lines, 'line'),
      exited.then(() => {
        throw new Error('Workerd exited before binding its socket');
      }),
    ]);
    const { port } = JSON.parse(line);
    const origin = `http://127.0.0.1:${port}`;
    async function waitFor(field, expected) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const state = await (await fetch(new URL('/state', origin))).json();
        if (state[field] === expected) return;
        await setTimeout(25);
      }
      assert.fail(`Worker did not reach ${field}=${expected}`);
    }
    await new Promise((resolve, reject) => {
      const client = get(new URL('/stream', origin), (response) => {
        response.once('data', () => {
          client.socket.resetAndDestroy();
          resolve();
        });
      });
      clients.push(client);
      client.once('error', reject);
    });
    await waitFor('settled', 1);
    const client = get(new URL('/json', origin));
    client.on('error', () => {});
    clients.push(client);
    await waitFor('started', 2);
    client.socket.resetAndDestroy();
    await waitFor('settled', 2);
  } finally {
    for (const client of clients) client.destroy();
    lines.close();
    worker.kill();
    await exited;
    await rm(fixture, { recursive: true, force: true });
  }
});
