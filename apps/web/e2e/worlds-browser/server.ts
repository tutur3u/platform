import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { plugin } from 'bun';
import {
  ROOM_LEASE_SECONDS,
  verifyRoomAdmission,
} from '../../../worlds/src/multiplayer/admission.ts';
import { ROOM_PROTOCOL } from '../../../worlds/src/multiplayer/room-protocol.ts';
import { createIdentity } from './identity.ts';

export const origin = 'https://tuturuuu.com';
export const sibling = 'https://outside.tuturuuu.com';

export async function startFixture() {
  const {
    WORLDS_FIXTURE_SHA: commit,
    WORLDS_FIXTURE_KEY: key,
    WORLDS_FIXTURE_CERT: cert,
  } = process.env;
  if (
    !commit ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    !key ||
    !cert ||
    process.env.WORLDS_FIXTURE_ISOLATED !== '1' ||
    process.platform !== 'linux' ||
    process.getuid?.() === 0 ||
    Object.keys(networkInterfaces()).some((name) => name !== 'lo')
  ) {
    throw new Error('Expected an unprivileged isolated fixture');
  }

  // Only HTML rendering needs the generated Start entry. Use the actual
  // Worker router for login, redemption, status, logout and room upgrades.
  plugin({
    name: 'worlds-fixture-html',
    setup(build) {
      build.onResolve(
        { filter: /^@tanstack\/react-start\/server-entry$/ },
        () => ({
          namespace: 'fixture',
          path: 'html',
        })
      );
      build.onLoad({ filter: /^html$/, namespace: 'fixture' }, () => ({
        loader: 'object',
        exports: {
          default: { fetch: () => new Response(null, { status: 404 }) },
        },
      }));
    },
  });
  const { createWorldsWorker } = await import('../../../worlds/src/worker.ts');
  const worker = createWorldsWorker({ build: { commit, builtAt: null } });
  const secret = randomBytes(48).toString('hex');
  const roomSecret = randomBytes(48).toString('hex');
  const identity = createIdentity(secret);
  const stats = {
    rooms: 0,
    redeems: 0,
    refusals: [] as { status: number; fromSibling: boolean }[],
    calls: 0,
    faults: 0,
  };
  let expectedActor = identity.actors.a;
  const nativeFetch = globalThis.fetch;
  const realNow = Date.now;
  const clock = new AsyncLocalStorage<number>();
  let offset = 0;
  // All Worker subrequests stay in process. The fixture identity endpoint
  // handles a HEAD comparison and a single-use redemption only.
  async function subrequest(input: RequestInfo | URL, init?: RequestInit) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === origin && !url.search) {
      if (
        request.method === 'POST' &&
        url.pathname === '/api/v1/auth/cross-app-token/verify'
      ) {
        stats.redeems++;
        return identity.fetch(request);
      }
      if (
        request.method === 'HEAD' &&
        url.pathname === '/api/v1/auth/cross-app-return'
      ) {
        return identity.fetch(request);
      }
    }
    stats.faults++;
    return new Response(null, { status: 403 });
  }

  const env = {
    TUTURUUU_APP_COORDINATION_SECRET: secret,
    WORLDS_VIEWER_ORIGIN: origin,
    WORLDS_ROOM_ADMISSION_SECRET: roomSecret,
    WORLDS_ROOMS: {
      idFromName: (name: string) => name,
      get: () => ({
        async fetch(request: Request) {
          stats.calls++;
          const grant = request.headers
            .get('authorization')
            ?.replace(/^Bearer /, '');
          const admission =
            grant && (await verifyRoomAdmission(grant, roomSecret));
          if (
            !admission ||
            admission.actorId !== expectedActor ||
            admission.leaseUntil - admission.issuedAt !== ROOM_LEASE_SECONDS ||
            ROOM_LEASE_SECONDS !== 900 ||
            request.headers.has('cookie') ||
            request.headers.get('sec-websocket-protocol') !== ROOM_PROTOCOL ||
            new URL(request.url).search
          ) {
            stats.faults++;
            return new Response(null, { status: 403 });
          }
          stats.rooms++;
          // The real Worker forwards the room response by status. Bun owns
          // the actual browser handshake in the outer HTTP adapter.
          return { status: 101 } as Response;
        },
      }),
    },
  };

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 443,
    development: false,
    tls: { key: Bun.file(key), cert: Bun.file(cert) },
    error() {
      stats.faults++;
      return new Response(null, { status: 500 });
    },
    websocket: {
      open(socket) {
        socket.send('admitted');
      },
      message(socket) {
        socket.close();
      },
    },
    async fetch(request, listener) {
      return clock.run(offset, async () => {
        // Serve one inert sibling document. Never send sibling requests to
        // the identity service, Worker or room transport.
        if (request.headers.get('host') === 'outside.tuturuuu.com') {
          if (
            request.method !== 'GET' ||
            request.url !== sibling + '/' ||
            request.headers.has('upgrade')
          )
            return new Response(null, { status: 403 });
          return new Response(
            '<!doctype html><title>Other origin</title><link rel="icon" href="data:,">',
            {
              headers: {
                'Content-Type': 'text/html',
                'Cache-Control': 'no-store',
              },
            }
          );
        }
        if (request.headers.get('host') !== 'tuturuuu.com')
          return new Response(null, { status: 403 });
        const url = new URL(request.url);
        if (url.origin !== origin) return new Response(null, { status: 403 });
        if (url.pathname === '/worlds/explore' || url.pathname === '/worlds') {
          return new Response('<!doctype html><title>Fixture hall</title>', {
            headers: {
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store',
            },
          });
        }
        if (!url.pathname.startsWith('/worlds/')) {
          if (url.pathname === '/api/v1/auth/cross-app-token/verify')
            return new Response(null, { status: 403 });
          return identity.fetch(request);
        }
        const response = await worker.fetch(request, env);
        if (response.status === 101) {
          if (
            listener.upgrade(request, {
              headers: { 'Sec-WebSocket-Protocol': ROOM_PROTOCOL },
            })
          )
            return;
          stats.faults++;
          return new Response(null, { status: 500 });
        }
        if (request.headers.has('upgrade'))
          stats.refusals.push({
            status: response.status,
            fromSibling: request.headers.get('origin') === sibling,
          });
        return response;
      });
    },
  });
  globalThis.fetch = subrequest as typeof fetch;
  Date.now = () => realNow() + (clock.getStore() ?? 0);
  return {
    stats,
    commit,
    identity,
    cert,
    expectActor(actor: 'a' | 'b') {
      expectedActor = identity.actors[actor];
    },
    advanceHour() {
      offset += 3600_000;
    },
    async stop() {
      Date.now = realNow;
      globalThis.fetch = nativeFetch;
      await server.stop(true);
    },
  };
}
