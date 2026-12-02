import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import voidConfig from '../void.config.ts';

const require = createRequire(import.meta.url);
const { default: workerd } = createRequire(require.resolve('wrangler'))(
  'workerd'
);
const { build } = createRequire(require.resolve('wrangler'))('esbuild');
const app = fileURLToPath(new URL('../', import.meta.url));
const apex = 'https://tuturuuu.com';
const calendarPath = '/api/v1/calendar/connections';
const routePath = '/api/v1/mobile-calendar';
const mountedPath = `/admin${routePath}${calendarPath}`;
const countsPath = '/__calendar_fixture_counts';
const backoffMarker = 'calendar-fixture-backoff';
const abortMarker = 'calendar-fixture-backoff-aborted';
const encodeJwtPart = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const jwtClaims = [
  encodeJwtPart({ alg: 'HS256', typ: 'JWT' }),
  encodeJwtPart({ sub: 'fixture-actor', role: 'authenticated', aal: 'aal2' }),
].join('.');
const fixtureToken = [
  jwtClaims,
  createHmac('sha256', 'calendar-runtime-fixture-only')
    .update(jwtClaims)
    .digest('base64url'),
].join('.');

const adminFixture = `
  import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
  import appConfig from './start-bridge.config';
  import { proxy } from './src/proxy';
  import * as route from './src/app/api/v1/mobile-calendar/[...path]/route';

  const handle = createBridgeHandler({
    mounts: { app: 'infrastructure', ...appConfig.mounts },
    endpoints: [{ pattern: '${routePath}/[...path]', module: route }],
    proxy,
    start: { fetch: () => { throw new Error('Unexpected page request'); } },
    assets: () => undefined,
    centralApiOrigin: () => 'https://web-fixture.invalid',
    forwardApi: () => { throw new Error('Unexpected central API request'); },
  });
  export default {
    fetch(request, env, ctx) {
      const response = handle(request, env, ctx);
      // Retain the real handler so workerd cannot hide a missed abort by
      // canceling its pending work when the client socket closes.
      ctx.waitUntil(response);
      return response;
    },
  };
`;

const gatewayFixture = `
  import gateway from '../gateway/src/worker';
  export default {
    fetch(request, env, ctx) {
      if (new URL(request.url).pathname === '${countsPath}') {
        return env.TEST_ORIGIN.fetch(request);
      }
      return gateway.fetch(request, env, ctx);
    },
  };
`;

const upstreamFixture = `
  const counts = { connected: 0, disconnected: 0 };
  export default {
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '${countsPath}') return Response.json(counts);
      const probe = url.searchParams.get('probe');
      if (
        url.origin !== 'https://calendar.tuturuuu.com' ||
        url.pathname !== '${calendarPath}' ||
        !Object.hasOwn(counts, probe) ||
        request.headers.get('authorization') !== 'Bearer ${fixtureToken}'
      ) {
        throw new Error('Unexpected Calendar fixture request');
      }
      const attempt = ++counts[probe];
      return Response.json({ attempt }, { status: attempt === 1 ? 503 : 200 });
    },
  };
`;

// Keep the real timer, duration and AbortSignal. Report its start across the
// process boundary so the test can reset the client socket during backoff
// and confirm the timer's signal was aborted by the disconnect.
const adminTestBindings = {
  name: 'calendar-route-test-bindings',
  setup(builder) {
    const fixtures = new Map([
      [
        '@tuturuuu/supabase/next/server',
        `export const createClient = async () => {
          throw new Error('Unexpected cookie session lookup');
        };
        export const createAdminClient = async () => ({
          auth: { getUser: async (token) => ({
            data: { user: token === '${fixtureToken}' ? { id: 'fixture-actor' } : null },
          }) },
        });`,
      ],
      [
        '@/lib/mobile-calendar/secret',
        `export const loadCalendarGatewaySecret = async () => 'x'.repeat(43);`,
      ],
      [
        'node:timers/promises',
        `import { setTimeout as sleep } from 'node:timers/promises';
        export function setTimeout(delay, value, options) {
          options.signal.addEventListener('abort', () => {
            console.log('${abortMarker}', options.signal.reason?.name);
          }, { once: true });
          const timer = sleep(delay, value, options);
          console.log('${backoffMarker}', delay, Date.now());
          return timer;
        }`,
      ],
    ]);
    builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
      if (!fixtures.has(path)) return;
      if (
        path === 'node:timers/promises' &&
        !importer.endsWith('/mobile-calendar/gateway.ts')
      )
        return;
      return { path, namespace: 'calendar-fixture' };
    });
    // Resolve workspace source and use the Admin build's Next.js shims.
    builder.onResolve(
      { filter: /^@tuturuuu\/supabase\/next\/(common|proxy|user)$/ },
      ({ path }) => ({
        path: join(
          app,
          '../../packages/supabase/src/next',
          basename(path) + '.ts'
        ),
      })
    );
    builder.onResolve({ filter: /^next\/(headers|server)$/ }, ({ path }) => ({
      path: join(app, '../../packages/start-bridge/src', path + '.ts'),
    }));
    builder.onResolve({ filter: /^@\// }, ({ path }) => ({
      path: join(app, 'src', path.slice(2)) + '.ts',
    }));
    builder.onLoad(
      { filter: /.*/, namespace: 'calendar-fixture' },
      ({ path }) => ({
        contents: fixtures.get(path),
        loader: 'js',
      })
    );
  },
};

async function bundle(contents, plugins = []) {
  const result = await build({
    stdin: { contents, resolveDir: app, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2022',
    external: ['node:*', 'cloudflare:*'],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

async function startFixture(t) {
  const fixture = await mkdtemp(join(tmpdir(), 'calendar-request-signal-'));
  let stopWorker;
  t.after(async () => {
    await stopWorker?.();
    await rm(fixture, { recursive: true, force: true });
  });
  const { compatibility_date: date, compatibility_flags: flags } =
    voidConfig.cloudflare;
  const gatewayConfig = await readFile(
    new URL('../../gateway/wrangler.jsonc', import.meta.url),
    'utf8'
  );
  const gatewayDate = gatewayConfig.match(
    /"compatibility_date"\s*:\s*"([^"]+)"/u
  )?.[1];
  const gatewayFlags = gatewayConfig.match(
    /"compatibility_flags"\s*:\s*(\[[^\]]*\])/u
  )?.[1];
  assert.ok(gatewayDate && gatewayFlags);
  await writeFile(join(fixture, 'gateway.mjs'), await bundle(gatewayFixture));
  await writeFile(
    join(fixture, 'admin.mjs'),
    await bundle(adminFixture, [adminTestBindings])
  );
  await writeFile(join(fixture, 'upstream.mjs'), upstreamFixture);
  await writeFile(
    join(fixture, 'worker.capnp'),
    `
    using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [
        (name = "gateway", worker = (
          modules = [(name = "gateway.mjs", esModule = embed "gateway.mjs")],
          compatibilityDate = ${JSON.stringify(gatewayDate)},
          compatibilityFlags = ${gatewayFlags},
          globalOutbound = "upstream",
          bindings = [
            (name = "PUBLIC_HOST", text = "tuturuuu.com"),
            (name = "GATEWAY_MOUNTED_PATHS", text = "/admin/*"),
            (name = "MOUNT_ADMIN", service = "admin"),
            (name = "TEST_ORIGIN", service = "upstream")
          ]
        )),
        (name = "admin", worker = (
          modules = [(name = "admin.mjs", esModule = embed "admin.mjs")],
          compatibilityDate = ${JSON.stringify(date)},
          compatibilityFlags = ${JSON.stringify(flags)},
          globalOutbound = "upstream"
        )),
        (name = "upstream", worker = (
          modules = [(name = "upstream.mjs", esModule = embed "upstream.mjs")],
          compatibilityDate = ${JSON.stringify(date)}
        ))
      ],
      sockets = [(name = "apex", address = "127.0.0.1:0", http = (style = proxy), service = "gateway")]
    );
  `
  );

  const worker = spawn(workerd, ['serve', 'worker.capnp', '--control-fd=3'], {
    cwd: fixture,
    stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
  });
  const exited = once(worker, 'exit');
  const control = createInterface({ input: worker.stdio[3] });
  const stdout = createInterface({ input: worker.stdout });
  const stderr = createInterface({ input: worker.stderr });
  stderr.on('line', (line) => t.diagnostic(line));
  stopWorker = async () => {
    control.close();
    stdout.close();
    stderr.close();
    worker.kill();
    await exited;
  };

  const [line] = await Promise.race([
    once(control, 'line'),
    exited.then(() => {
      throw new Error('Calendar workerd exited before listening');
    }),
  ]);
  const { port } = JSON.parse(line);
  return { port, stdout, stderr };
}

function apexRequest(port, path, readResponse) {
  return get(
    {
      host: '127.0.0.1',
      port,
      path: new URL(path, apex).href,
      headers: { authorization: `Bearer ${fixtureToken}` },
      agent: false,
    },
    readResponse
  );
}

function readApex(port, path) {
  return new Promise((resolve, reject) => {
    const request = apexRequest(port, path, async (response) => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        const bytes = Buffer.concat(chunks).toString();
        assert.equal(response.statusCode, 200, bytes);
        resolve({ body: JSON.parse(bytes), headers: response.headers });
      } catch (error) {
        reject(error);
      }
    });
    request.once('error', reject);
    request.setTimeout(5000, () =>
      request.destroy(new Error('Apex fixture timed out'))
    );
  });
}

test(
  'an apex Calendar client disconnect stops the real gateway retry',
  { timeout: 120_000 },
  async (t) => {
    const { port, stdout, stderr } = await startFixture(t);
    const connected = await readApex(port, `${mountedPath}?probe=connected`);
    assert.equal(connected.headers['x-gateway-cache'], 'MOUNT');
    assert.deepEqual(connected.body, { attempt: 2 });

    let caller;
    const start = Promise.withResolvers();
    let abortReason;
    const onLine = (line) => {
      const abortMatch = line.match(new RegExp(`${abortMarker} (\\w+)`));
      if (abortMatch) abortReason = abortMatch[1];
      const match = line.match(new RegExp(`${backoffMarker} (\\d+) (\\d+)`));
      if (!match || !caller?.socket || caller.socket.destroyed) return;
      const elapsed = Date.now() - Number(match[2]);
      const delay = Number(match[1]);
      try {
        caller.socket.resetAndDestroy();
        assert.ok(
          elapsed >= 0 && elapsed < delay,
          'Missed the real backoff window'
        );
        start.resolve(delay);
      } catch (error) {
        start.reject(error);
      }
    };
    stdout.on('line', onLine);
    stderr.on('line', onLine);
    try {
      caller = apexRequest(port, `${mountedPath}?probe=disconnected`);
      caller.on('error', () => {});
      const delay = await Promise.race([
        start.promise,
        sleep(5000, undefined, { ref: false }).then(() => {
          throw new Error('The real Calendar retry did not enter backoff');
        }),
      ]);
      assert.ok(delay >= 150 && delay <= 249);
      await sleep(delay + 250);
      const { body } = await readApex(port, countsPath);
      assert.deepEqual(body, { connected: 2, disconnected: 1 });
      assert.equal(
        abortReason,
        'AbortError',
        'Client reset did not abort the Calendar retry signal'
      );
    } finally {
      stdout.off('line', onLine);
      stderr.off('line', onLine);
      caller?.destroy();
    }
  }
);
