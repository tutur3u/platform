import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  type LabsRuntimeFixture,
  createLabsRuntimeFixture,
  READ_ONLY_ACTOR,
  SECOND_SERVER,
} from './worker-labs-test-fixture.ts';
import worker, { createWorldsWorker } from './worker.ts';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response(null, { status: 404 }) },
}));

const apex = 'https://tuturuuu.com';
const legacy = 'https://worlds.tuturuuu.com';

test('serves the mounted build info without caching', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  const commit = 'a'.repeat(40);
  const builtAt = '2026-12-16T10:00:00.000Z';
  const sealed = createWorldsWorker({ build: { commit, builtAt } });
  const response = await sealed.fetch(
    new Request(apex + '/worlds/api/build-info'),
    env
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({
    appName: 'worlds',
    commit,
    commitHash: commit,
    builtAt,
  });
  const head = await sealed.fetch(
    new Request(apex + '/worlds/api/build-info', { method: 'HEAD' }),
    env
  );
  expect(head.status).toBe(200);
  expect(await head.text()).toBe('');
  expect(
    (await sealed.fetch(new Request(apex + '/api/build-info'), env)).status
  ).toBe(404);
});

test('refuses to report an unsealed build commit', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  for (const commit of [null, 'main', 'A'.repeat(40)]) {
    const response = await createWorldsWorker({
      build: { commit, builtAt: null },
    }).fetch(new Request(apex + '/worlds/api/build-info'), env);
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      appName: 'worlds',
      error: 'Build commit is not sealed',
    });
  }
  // Outside a Vite build the define is absent, which reads as unsealed.
  const unsealed = await worker.fetch(
    new Request(apex + '/worlds/api/build-info'),
    env
  );
  expect(unsealed.status).toBe(500);
});

test('build info drops an unparseable build time and refuses writes', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  const commit = 'b'.repeat(40);
  const sealed = createWorldsWorker({ build: { commit, builtAt: 'never' } });
  const response = await sealed.fetch(
    new Request(apex + '/worlds/api/build-info'),
    env
  );
  expect(await response.json()).toEqual({
    appName: 'worlds',
    commit,
    commitHash: commit,
  });
  const post = await sealed.fetch(
    new Request(apex + '/worlds/api/build-info', { method: 'POST' }),
    env
  );
  expect(post.status).toBe(405);
  expect(post.headers.get('Allow')).toBe('GET, HEAD');
});

test.each(['/hive', '/hive/scene/room'])(
  'redirects the legacy Worlds section %s with its query',
  async (path) => {
    const response = await worker.fetch(
      new Request(`${apex}/worlds${path}?a=1&a=2&view=3d`),
      { WORLDS_VIEWER_ORIGIN: apex }
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe(
      `/worlds/labs${path.slice(5)}?a=1&a=2&view=3d`
    );
  }
);

test.each(['/login', '/verify-token'])(
  'keeps %s available only on the configured non-apex origin',
  async (path) => {
    const apexRequest = new Request(apex + path);
    const legacyRequest = new Request(legacy + path + '?nextUrl=%2Fworlds');
    expect(
      (await worker.fetch(apexRequest, { WORLDS_VIEWER_ORIGIN: apex })).status
    ).toBe(404);
    expect(
      (await worker.fetch(legacyRequest, { WORLDS_VIEWER_ORIGIN: apex })).status
    ).toBe(404);
    const response = await worker.fetch(legacyRequest, {
      WORLDS_VIEWER_ORIGIN: legacy,
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(
      `/worlds${path}?nextUrl=%2Fworlds`
    );
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  }
);

test('dispatches auth, logout and room paths at the mount', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  expect(
    (await worker.fetch(new Request(apex + '/worlds/login'), env)).status
  ).toBe(503);
  expect(
    (await worker.fetch(new Request(apex + '/worlds/verify-token'), env)).status
  ).toBe(503);
  expect(
    (
      await worker.fetch(
        new Request(apex + '/worlds/logout', {
          method: 'POST',
          headers: { Origin: apex },
        }),
        env
      )
    ).status
  ).toBe(303);
  expect(
    (await worker.fetch(new Request(apex + '/worlds/api/room'), env)).status
  ).toBe(426);
});

test('answers whether the page is signed in to Worlds', async () => {
  const request = new Request(apex + '/worlds/api/session');
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  expect((await worker.fetch(request, env)).status).toBe(503);
  const response = await worker.fetch(request, {
    ...env,
    TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-worlds-session-fixture-key',
  });
  expect(response.status).toBe(401);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
});

test('routes the Labs socket through its consolidation gate', async () => {
  const request = new Request(apex + '/worlds/api/labs/room');
  expect(
    (await worker.fetch(request, { WORLDS_VIEWER_ORIGIN: apex })).status
  ).toBe(404);
  expect(
    (
      await worker.fetch(request, {
        WORLDS_VIEWER_ORIGIN: apex,
        WORLDS_CONSOLIDATION_ENABLED: 'true',
      })
    ).status
  ).toBe(426);
});

test('exports a scheduled entrypoint that registers disabled work without adapters', async () => {
  const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
  worker.scheduled(
    { scheduledTime: 1_790_000_000_000 },
    { WORLDS_CONSOLIDATION_ENABLED: 'true', WORLDS_LABS_CRON_ENABLED: 'true' },
    { waitUntil }
  );
  expect(waitUntil).toHaveBeenCalledTimes(1);
  expect(await waitUntil.mock.calls[0]?.[0]).toEqual({ status: 'disabled' });
});

type RoomSocket = WebSocket & { accept(): void };
type RoomFrame = { type: string; [field: string]: unknown };

async function openRoom(
  response: Promise<Response & { webSocket: WebSocket | null }>
) {
  const { status, webSocket } = await response;
  expect(status).toBe(101);
  if (!webSocket) throw new Error('Missing upgraded WebSocket');
  const socket = webSocket as RoomSocket;
  socket.accept();
  return socket;
}

function closeCode(socket: WebSocket) {
  return new Promise<number>((resolve) => {
    socket.addEventListener('close', ({ code }) => resolve(code), {
      once: true,
    });
  });
}

function sendForReply(socket: WebSocket, frame: RoomFrame) {
  const reply = new Promise<RoomFrame>((resolve, reject) => {
    socket.addEventListener(
      'message',
      ({ data }) => {
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(error);
        }
      },
      { once: true }
    );
  });
  socket.send(JSON.stringify(frame));
  return reply;
}

describe('Labs Worker and Durable Object on workerd', () => {
  let fixture: LabsRuntimeFixture;

  beforeAll(() => {
    fixture = createLabsRuntimeFixture();
  }, 60_000);
  afterAll(() => fixture?.dispose());

  test(
    'follows a verified workspace shortcut on workerd',
    { timeout: 30_000 },
    async () => {
      await fixture.withRuntime(async (runtime) => {
        const response = await runtime.dispatchFetch(
          'https://tuturuuu.com/worlds/team',
          {
            headers: { cookie: '__Host-ttr_session=fixture' },
            redirect: 'manual',
          }
        );
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe(
          '/00000000-0000-4000-8000-000000000001/worlds'
        );
      });
    }
  );

  test(
    'closes the Labs socket and preserves the stop fence across restart',
    { timeout: 30_000 },
    async () => {
      await fixture.withRuntime(async (runtime) => {
        const socket = await openRoom(fixture.join(runtime));
        const closed = closeCode(socket);
        expect((await fixture.stop(runtime)).status).toBe(204);
        expect(await closed).toBe(1001);
        expect((await fixture.join(runtime)).status).toBe(503);
      }, 'stop-restart');
      await fixture.withRuntime(async (runtime) => {
        expect((await fixture.join(runtime)).status).toBe(503);
      }, 'stop-restart');
    }
  );

  test('grants exactly one concurrent socket to the same actor in a room', async () => {
    await fixture.withRuntime(async (runtime) => {
      const first = fixture.join(runtime);
      const second = fixture.join(runtime);
      const responses = await Promise.all([first, second]);
      expect(responses.map(({ status }) => status).sort()).toEqual([101, 409]);
      expect(
        responses.filter(({ webSocket }) => webSocket !== null)
      ).toHaveLength(1);
    });
  });

  test('derives a separate room and stop fence for each authorized server', async () => {
    await fixture.withRuntime(async (runtime) => {
      expect((await fixture.stop(runtime)).status).toBe(204);
      expect((await fixture.join(runtime)).status).toBe(503);
      const other = await openRoom(
        fixture.join(runtime, undefined, SECOND_SERVER)
      );
      await expect(
        sendForReply(other, { type: 'sync.hello' })
      ).resolves.toEqual({
        type: 'sync.snapshot',
        opSeq: '9007199254740992',
        state: null,
      });
    });
  });

  test('checks membership in the requested server before upgrading the socket', async () => {
    await fixture.withRuntime(async (runtime) => {
      const notAMember = await fixture.join(
        runtime,
        READ_ONLY_ACTOR,
        SECOND_SERVER
      );
      expect(notAMember.status).toBe(403);
      expect(notAMember.webSocket).toBeNull();
      await openRoom(fixture.join(runtime, READ_ONLY_ACTOR));
    });
  });

  test('round-trips update bytes and the full sequence through a Durable Object restart', async () => {
    const update = 'AP+A/w==';
    await fixture.withRuntime(async (runtime) => {
      const socket = await openRoom(fixture.join(runtime));
      await expect(
        sendForReply(socket, { type: 'sync.update', update })
      ).resolves.toEqual({
        type: 'sync.update',
        opSeq: '9007199254740993',
        update,
      });
    }, 'document-restart');
    await fixture.withRuntime(async (runtime) => {
      const socket = await openRoom(fixture.join(runtime));
      await expect(
        sendForReply(socket, { type: 'sync.hello' })
      ).resolves.toEqual({
        type: 'sync.snapshot',
        opSeq: '9007199254740993',
        state: update,
      });
    }, 'document-restart');
  });

  test('rejects noncanonical update encoding before changing persisted state', async () => {
    await fixture.withRuntime(async (runtime) => {
      const socket = await openRoom(fixture.join(runtime));
      const closed = closeCode(socket);
      const outcome = await Promise.race([
        closed,
        sendForReply(socket, { type: 'sync.update', update: 'AQ' }),
      ]);
      expect(outcome).toBe(1008);
      const observer = await openRoom(fixture.join(runtime, READ_ONLY_ACTOR));
      await expect(
        sendForReply(observer, { type: 'sync.hello' })
      ).resolves.toEqual({
        type: 'sync.snapshot',
        opSeq: '9007199254740992',
        state: null,
      });
    });
  });

  test('closes a member whose write fails authorization and keeps processing authorized writes', async () => {
    await fixture.withRuntime(async (runtime) => {
      const observer = await openRoom(fixture.join(runtime));
      const reader = await openRoom(fixture.join(runtime, READ_ONLY_ACTOR));
      const updates: RoomFrame[] = [];
      observer.addEventListener('message', ({ data }) => {
        const frame: RoomFrame = JSON.parse(data);
        if (frame.type === 'sync.update') updates.push(frame);
      });
      const closed = closeCode(reader);
      reader.send(JSON.stringify({ type: 'sync.update', update: 'AQ==' }));
      expect(await closed).toBe(1011);

      // Presence from the closed member may arrive before the write response.
      const acknowledged = new Promise<void>((resolve) => {
        function onMessage({ data }: MessageEvent) {
          if (JSON.parse(data).type !== 'sync.update') return;
          observer.removeEventListener('message', onMessage);
          resolve();
        }
        observer.addEventListener('message', onMessage);
      });
      observer.send(JSON.stringify({ type: 'sync.update', update: 'Ag==' }));
      await acknowledged;
      expect(updates).toEqual([
        { type: 'sync.update', opSeq: '9007199254740993', update: 'Ag==' },
      ]);
    });
  });
});

test('the workspace shortcut rejects anonymous visitors before the router', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  for (const path of ['/worlds/personal', '/worlds/missing/']) {
    const response = await worker.fetch(new Request(apex + path), env);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
  }
  for (const path of ['/worlds/explore', '/worlds/edufest']) {
    expect((await worker.fetch(new Request(apex + path), env)).status).toBe(
      404
    );
  }
});
