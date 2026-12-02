import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createRequire, stripTypeScriptTypes } from 'node:module';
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

for (const throughGateway of [false, true]) {
  test(
    `Calendar backoff stops after a disconnect via ${throughGateway ? 'the apex gateway binding' : 'Infrastructure directly'}`,
    { timeout: 120_000 },
    async () => {
      const { compatibility_date: date, compatibility_flags: flags } =
        voidConfig.cloudflare;
      assert.ok(flags.includes('enable_request_signal'));
      const fixture = await mkdtemp(join(tmpdir(), 'calendar-request-signal-'));
      await writeFile(join(fixture, 'worker.mjs'), fixtureSource);
      const gatewayConfig = await readFile(
        new URL('../../gateway/wrangler.jsonc', import.meta.url),
        'utf8'
      );
      const gatewayDate = gatewayConfig.match(
        /"compatibility_date": "([^"]+)"/u
      )?.[1];
      const gatewayFlags = gatewayConfig.match(
        /"compatibility_flags": (\[[^\]]*\])/u
      )?.[1];
      assert.ok(gatewayDate && gatewayFlags);
      const gatewayForwarding = await readFile(
        new URL('../../gateway/src/forwarding-headers.ts', import.meta.url),
        'utf8'
      );
      await writeFile(
        join(fixture, 'forwarding-headers.mjs'),
        stripTypeScriptTypes(gatewayForwarding)
      );
      await writeFile(
        join(fixture, 'gateway.mjs'),
        `
        import { mountedRequest } from './forwarding-headers.mjs';
        export default {
          fetch(request, env) {
            return env.ADMIN.fetch(
              mountedRequest(request, new URL(request.url).pathname)
            );
          },
        };
        `
      );
      await writeFile(
        join(fixture, 'worker.capnp'),
        `
      using Workerd = import "/workerd/workerd.capnp";
      const config :Workerd.Config = (
        services = [(name = "admin", worker = (
          modules = [(name = "worker.mjs", esModule = embed "worker.mjs")],
          compatibilityDate = ${JSON.stringify(date)},
          compatibilityFlags = ${JSON.stringify(flags)}
        )), (name = "gateway", worker = (
          modules = [
            (name = "gateway.mjs", esModule = embed "gateway.mjs"),
            (name = "forwarding-headers.mjs", esModule = embed "forwarding-headers.mjs")
          ],
          compatibilityDate = ${JSON.stringify(gatewayDate)},
          compatibilityFlags = ${gatewayFlags},
          bindings = [(name = "ADMIN", service = "admin")]
        ))],
        sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "${throughGateway ? 'gateway' : 'admin'}")]
      );
    `
      );
      const worker = spawn(
        workerd,
        ['serve', 'worker.capnp', '--control-fd=3'],
        {
          cwd: fixture,
          stdio: ['ignore', 'inherit', 'inherit', 'pipe'],
        }
      );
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
        caller = get(
          new URL(
            throughGateway
              ? '/admin/api/v1/mobile-calendar/api/v1/calendar/connections'
              : '/api/v1/mobile-calendar/api/v1/calendar/connections',
            origin
          ),
          { headers: { 'x-forwarded-host': 'fixture.invalid' } }
        );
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
}
