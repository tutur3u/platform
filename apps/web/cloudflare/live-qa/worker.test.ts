import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import {
  dashboardRelayPreparePath,
  dashboardRelaySocketPath,
  type DashboardRelayPreparation,
  relayAttemptDigest,
  relayOutcomeSchema,
  relayProofHeader,
  signRelayProof,
  verifyRelayProof,
} from '../../src/lib/live/dashboard-relay-protocol';

const workerTools = createRequire(
  import.meta.resolve('@cloudflare/vite-plugin')
);
const { Miniflare, convertV4MiniflareOptions } = workerTools('miniflare');
const { build } = workerTools('esbuild');
const origin = 'http://localhost';
const fixtureKey = 'local-fixture-signed-live-relay-secret';
const provider = `
export default {
  fetch(request) {
    const upstreamUrl = new URL(request.url);
    const auth = request.headers.get('Authorization');
    if (upstreamUrl.search || !auth?.startsWith('Token auth_tokens/')) {
      return new Response(null, { status: 400 });
    }
    const token = auth.slice('Token '.length);
    if (token === 'auth_tokens/redirected') {
      return Response.redirect('https://relay.invalid/', 307);
    }
    const pair = new WebSocketPair();
    const socket = pair[1];
    socket.accept();
    let setup = false;
    socket.addEventListener('message', (event) => {
      if (setup) {
        socket.send(event.data);
      } else if (token === 'auth_tokens/refused') {
        socket.close(1008, 'Requested model is not available to this project');
      } else if (token === 'auth_tokens/model-mentioned') {
        socket.close(1008, 'Invalid setup for models/gemini-4-live');
      } else if (token === 'auth_tokens/usage-before-setup') {
        socket.send('{"usageMetadata":{"totalTokenCount":1}}');
        socket.close(1008, 'Requested model is not available');
      } else if (token === 'auth_tokens/malformed') {
        socket.close(1007, '');
      } else {
        setup = true;
        socket.send('{"setupComplete":{}}');
      }
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
};
`;

let runtime: InstanceType<typeof Miniflare> | undefined;

afterEach(async () => {
  await runtime?.dispose();
  runtime = undefined;
});

async function start() {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./worker.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'import'],
    external: ['cloudflare:*'],
    logLevel: 'silent',
  });
  runtime = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'qa-relay',
          modules: [
            {
              type: 'ESModule',
              path: 'relay.mjs',
              contents: bundle.outputFiles[0].text,
            },
          ],
          compatibilityDate: '2026-10-19',
          outboundService: 'provider',
          bindings: { WEB_LIVE_QA_RELAY_KEY: fixtureKey },
          durableObjects: {
            STARTS: { className: 'DashboardLiveQaStart', useSQLite: true },
          },
        },
        {
          name: 'provider',
          modules: true,
          script: provider,
          compatibilityDate: '2026-10-19',
        },
      ],
    })
  );
  await runtime.ready;
  return runtime;
}

function input(): DashboardRelayPreparation {
  const now = Date.now();
  return {
    actorId: crypto.randomUUID(),
    mintId: crypto.randomUUID(),
    model: 'gemini-4-live',
    token: 'auth_tokens/refused',
    origin,
    expiresAt: now + 60_000,
    proofExpiresAt: now + 10_000,
  };
}

async function prepare(
  runtime: InstanceType<typeof Miniflare>,
  request: DashboardRelayPreparation
) {
  const body = JSON.stringify(request);
  const reply = await runtime.dispatchFetch(
    origin + dashboardRelayPreparePath,
    {
      method: 'POST',
      headers: {
        [relayProofHeader]: await signRelayProof(fixtureKey, 'request', body),
      },
      body,
    }
  );
  const text = await reply.text();
  expect(reply.status).toBe(200);
  expect(
    await verifyRelayProof(
      fixtureKey,
      'outcome',
      text,
      reply.headers.get(relayProofHeader)
    )
  ).toBe(true);
  const result = relayOutcomeSchema.parse(JSON.parse(text));
  expect(result.attempt).toBe(await relayAttemptDigest(request));
  return result;
}

it('reports a token-bound refusal once and accepts one replacement from the same actor', async () => {
  const relay = await start();
  const first = input();
  const refusal = await prepare(relay, first);
  expect(refusal.status).toBe('model_denied');
  expect(await prepare(relay, first)).toEqual(refusal);

  const previous = {
    ...first,
    token: 'auth_tokens/previous',
    model: 'gemini-3.8-live',
  } as const;
  expect(
    (await prepare(relay, { ...previous, actorId: crypto.randomUUID() })).status
  ).toBe('failed');
  expect(
    (await prepare(relay, { ...first, token: 'auth_tokens/another-preferred' }))
      .status
  ).toBe('failed');
  const replacement = await prepare(relay, previous);
  expect(replacement.status).toBe('ready');
  if (replacement.status !== 'ready') throw new Error('Missing replacement');
  expect(await prepare(relay, previous)).toEqual(replacement);
  expect(
    (
      await prepare(relay, {
        ...previous,
        token: 'auth_tokens/another-previous',
      })
    ).status
  ).toBe('failed');

  const socketUrl = new URL(dashboardRelaySocketPath, origin);
  socketUrl.searchParams.set('key', replacement.token);
  const wrongOrigin = await relay.dispatchFetch(socketUrl, {
    headers: { upgrade: 'websocket', origin: 'http://127.0.0.1:9999' },
  });
  expect(wrongOrigin.status).toBe(403);
  const connection = await relay.dispatchFetch(socketUrl, {
    headers: { upgrade: 'websocket', origin },
  });
  expect(connection.status).toBe(101);
  const client = connection.webSocket;
  if (!client) throw new Error('Missing client connection');
  client.accept();
  try {
    const setup = new Promise((resolve) =>
      client.addEventListener(
        'message',
        (event: MessageEvent) => resolve(event.data),
        { once: true }
      )
    );
    client.send('{"setup":{"model":"models/gemini-3.8-live"}}');
    expect(await setup).toBe('{"setupComplete":{}}');
    const text = '{"realtimeInput":{"text":"transport fixture"}}';
    const echo = new Promise((resolve) =>
      client.addEventListener(
        'message',
        (event: MessageEvent) => resolve(event.data),
        { once: true }
      )
    );
    client.send(text);
    expect(await echo).toBe(text);
    const duplicate = await relay.dispatchFetch(socketUrl, {
      headers: { upgrade: 'websocket', origin },
    });
    expect(duplicate.status).toBe(403);
  } finally {
    client.close(1000);
  }
}, 20_000);

it('rejects forged setup reports and declines fallback for generic 1007', async () => {
  const relay = await start();
  const first = { ...input(), token: 'auth_tokens/malformed' };
  const forged = await relay.dispatchFetch(origin + dashboardRelayPreparePath, {
    method: 'POST',
    headers: { [relayProofHeader]: 'forged' },
    body: JSON.stringify(first),
  });
  expect(forged.status).toBe(403);
  expect((await prepare(relay, first)).status).toBe('empty_failure');
  expect(
    (
      await prepare(relay, {
        ...first,
        token: 'auth_tokens/previous',
        model: 'gemini-3.8-live',
      })
    ).status
  ).toBe('failed');
}, 20_000);

it('declines a provider redirect without admitting a replacement', async () => {
  const relay = await start();
  const first = { ...input(), token: 'auth_tokens/redirected' };
  expect((await prepare(relay, first)).status).toBe('empty_failure');
  expect(
    (
      await prepare(relay, {
        ...first,
        token: 'auth_tokens/previous',
        model: 'gemini-3.8-live',
      })
    ).status
  ).toBe('failed');
}, 20_000);

it('reports a model name in a setup error as an empty failure without fallback', async () => {
  const relay = await start();
  const first = { ...input(), token: 'auth_tokens/model-mentioned' };
  expect((await prepare(relay, first)).status).toBe('empty_failure');
  expect(
    (
      await prepare(relay, {
        ...first,
        token: 'auth_tokens/previous',
        model: 'gemini-3.8-live',
      })
    ).status
  ).toBe('failed');
}, 20_000);

it('retains uncertainty when upstream emits usage before closing', async () => {
  const relay = await start();
  const first = { ...input(), token: 'auth_tokens/usage-before-setup' };
  expect((await prepare(relay, first)).status).toBe('failed');
}, 20_000);
