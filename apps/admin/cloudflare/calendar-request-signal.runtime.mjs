import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import voidConfig from '../void.config.ts';

const utilsRequire = createRequire(
  new URL('../../../packages/utils/package.json', import.meta.url)
);
const { default: workerd } = createRequire(utilsRequire.resolve('miniflare'))(
  'workerd'
);

const fixtureSource = `
  let state = 'idle';
  export default {
    async fetch(request, _env, ctx) {
      if (new URL(request.url).pathname === '/state') return new Response(state);
      const backoff = new Promise((resolve) => {
        const timer = setTimeout(() => {
          state = 'replayed';
          resolve();
        }, 5000);
        request.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          state = 'aborted';
          resolve();
        }, { once: true });
        state = 'backoff';
      });
      ctx.waitUntil(backoff);
      await backoff;
      return new Response();
    },
  };
`;

test(
  'Infrastructure receives an abort signal when a Calendar caller disconnects',
  { timeout: 12_000 },
  async () => {
    const { compatibility_date: date, compatibility_flags: flags } =
      voidConfig.cloudflare;
    assert.ok(flags.includes('enable_request_signal'));
    const fixture = await mkdtemp(join(tmpdir(), 'calendar-request-signal-'));
    await writeFile(join(fixture, 'worker.mjs'), fixtureSource);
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
    let caller;
    try {
      const [line] = await Promise.race([
        once(lines, 'line'),
        exited.then(() => {
          throw new Error('Workerd exited before binding its socket');
        }),
      ]);
      const { port } = JSON.parse(line);
      const origin = `http://127.0.0.1:${port}`;
      const awaitState = async (expected) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          const response = await fetch(new URL('/state', origin), {
            signal: AbortSignal.timeout(1000),
          });
          if ((await response.text()) === expected) return;
          await sleep(25);
        }
        assert.fail(`Worker did not reach ${expected}`);
      };
      caller = get(new URL('/calendar', origin));
      caller.on('error', () => {});
      await awaitState('backoff');
      caller.socket.resetAndDestroy();
      await awaitState('aborted');
    } finally {
      caller?.destroy();
      lines.close();
      worker.kill();
      await exited;
      await rm(fixture, { recursive: true, force: true });
    }
  }
);
