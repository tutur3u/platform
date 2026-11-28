import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { expect, test, vi } from 'vitest';
import { issueLabsAdmission } from './labs-realtime/labs-admission.ts';
import { WORLDS_SESSION_COOKIE } from './session/session.ts';
import worker from './worker.ts';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response(null, { status: 404 }) },
}));

const apex = 'https://tuturuuu.com';
const legacy = 'https://worlds.tuturuuu.com';

test('serves the mounted build info without caching', async () => {
  const env = { WORLDS_VIEWER_ORIGIN: apex };
  const response = await worker.fetch(
    new Request(apex + '/worlds/api/build-info'),
    env
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({
    app: 'worlds',
    basePath: '/worlds',
    ok: true,
  });
  expect(
    (await worker.fetch(new Request(apex + '/api/build-info'), env)).status
  ).toBe(404);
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

test('workerd closes the Labs socket and preserves the stop fence across restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'worlds-labs-stop-'));
  const actorId = '00000000-0000-4000-8000-000000000002';
  const serverId = '00000000-0000-4000-8000-000000000001';
  const sessionSecret = 'synthetic-worlds-workerd-session-fixture';
  const stopSecret = 'synthetic-worlds-workerd-stop-fixture';
  const source = (path: string) =>
    JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));
  const entry = join(directory, 'entry.ts');
  const scriptPath = join(directory, 'worker.mjs');
  // Reuse the app's installed Cloudflare runtime. The fixture replaces only the
  // unrelated rendering entrypoint and supplies local membership and signing keys.
  try {
    const require = createRequire(import.meta.resolve('cf/config'));
    const { convertV4MiniflareOptions, Miniflare } = require('miniflare');
    writeFileSync(
      entry,
      `
      import { createWorldsWorker, LabsRoom as Room } from ${source('./worker.ts')};
      import { labsRoomName } from ${source('./labs-realtime/labs-admission.ts')};
      import { LABS_STOP_PATH } from ${source('./labs-realtime/labs-room.ts')};
      const settings = ${JSON.stringify({
        WORLDS_VIEWER_ORIGIN: apex,
        WORLDS_CONSOLIDATION_ENABLED: 'true',
        TUTURUUU_APP_COORDINATION_SECRET: sessionSecret,
        WORLDS_LABS_ADMISSION_SECRET:
          'synthetic-worlds-workerd-admission-fixture',
        WORLDS_LABS_STOP_SECRET: stopSecret,
      })};
      export class LabsRoom extends Room {
        constructor(ctx, env) { super(ctx, { ...env, ...settings }); }
      }
      const worker = createWorldsWorker({
        verifyAccess: async ({ actorId, serverId }) =>
          actorId === '${actorId}' && serverId === '${serverId}' ? 'member' : null,
      });
      export default {
        fetch(request, env) {
          if (new URL(request.url).pathname !== '/fixture/stop')
            return worker.fetch(request, { ...env, ...settings });
          const rooms = env.WORLDS_LABS_ROOMS;
          const room = rooms.get(rooms.idFromName(labsRoomName('${serverId}')));
          return room.fetch(new Request('https://worlds-labs-room.internal' + LABS_STOP_PATH, {
            method: 'POST',
            headers: { authorization: request.headers.get('authorization') },
          }));
        },
      };
    `
    );
    execFileSync(
      'bun',
      [
        '-e',
        `
      const result = await Bun.build({
        entrypoints: [process.argv[1]],
        target: 'node',
        plugins: [{
          name: 'fixture-renderer',
          setup(build) {
            build.onResolve({ filter: new RegExp('^@tanstack/react-start/server-entry$') },
              () => ({ path: 'renderer', namespace: 'fixture' }));
            build.onLoad({ filter: /^renderer$/, namespace: 'fixture' },
              () => ({ contents: 'export default { fetch: () => new Response(null, { status: 404 }) };' }));
          },
        }],
      });
      await Bun.write(process.argv[2], result.outputs[0]);
    `,
        entry,
        scriptPath,
      ],
      { timeout: 15_000 }
    );

    const script = readFileSync(scriptPath, 'utf8');
    const start = () =>
      new Miniflare(
        convertV4MiniflareOptions({
          modules: true,
          script,
          compatibilityDate: '2026-10-19',
          compatibilityFlags: ['nodejs_compat'],
          durableObjects: {
            WORLDS_LABS_ROOMS: { className: 'LabsRoom', useSQLite: true },
          },
          resourcePersistencePath: join(directory, 'storage'),
        })
      );
    const now = Date.now();
    const { token } = createAppSessionToken(
      { targetApp: 'worlds', userId: actorId, expiresInSeconds: 120 },
      { secret: sessionSecret, now: new Date(now) }
    );
    const stop = await issueLabsAdmission(
      serverId,
      async () => ({
        id: actorId,
        role: 'admin',
        sessionExpiresAt: Math.floor(now / 1000) + 120,
      }),
      stopSecret,
      Date.now,
      'stop'
    );
    expect(stop).toBeTruthy();
    const joinRoom = (runtime: ReturnType<typeof start>) =>
      runtime.dispatchFetch(
        `${apex}/worlds/api/labs/room?serverId=${serverId}`,
        {
          headers: {
            origin: apex,
            upgrade: 'websocket',
            cookie: `${WORLDS_SESSION_COOKIE}=${token}`,
          },
        }
      );
    const runtime = start();
    try {
      const joined = await joinRoom(runtime);
      expect(joined.status).toBe(101);
      const socket = joined.webSocket;
      expect(socket).toBeTruthy();
      const closed = new Promise<number>((resolve) => {
        socket.addEventListener(
          'close',
          ({ code }: CloseEvent) => resolve(code),
          { once: true }
        );
      });
      socket.accept();
      const stopped = await runtime.dispatchFetch(apex + '/fixture/stop', {
        method: 'POST',
        headers: { authorization: `Bearer ${stop}` },
      });
      expect(stopped.status).toBe(204);
      expect(await closed).toBe(1001);
      expect((await joinRoom(runtime)).status).toBe(503);
    } finally {
      await runtime.dispose();
    }
    const restarted = start();
    try {
      expect((await joinRoom(restarted)).status).toBe(503);
    } finally {
      await restarted.dispose();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);
