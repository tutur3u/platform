import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { issueLabsAdmission } from './labs-realtime/labs-admission.ts';
import { WORLDS_SESSION_COOKIE } from './session/session.ts';

const ORIGIN = 'https://tuturuuu.com';
const SERVER = '00000000-0000-4000-8000-000000000001';
export const SECOND_SERVER = '00000000-0000-4000-8000-000000000002';
const ACTOR = '00000000-0000-4000-8000-000000000003';
export const READ_ONLY_ACTOR = '00000000-0000-4000-8000-000000000004';
const SESSION_SECRET = 'synthetic-worlds-workerd-session-fixture';
const STOP_SECRET = 'synthetic-worlds-workerd-stop-fixture';
const SETTINGS = {
  WORLDS_VIEWER_ORIGIN: ORIGIN,
  WORLDS_CONSOLIDATION_ENABLED: 'true',
  TUTURUUU_APP_COORDINATION_SECRET: SESSION_SECRET,
  WORLDS_LABS_ADMISSION_SECRET: 'synthetic-worlds-workerd-admission-fixture',
  WORLDS_LABS_STOP_SECRET: STOP_SECRET,
};

function compileFixture(directory: string) {
  const source = (path: string) =>
    JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));
  const entry = join(directory, 'entry.ts');
  const scriptPath = join(directory, 'worker.mjs');
  // Replace rendering and inject membership and document storage. Room routing,
  // admission, WebSockets and storage run in workerd.
  writeFileSync(
    entry,
    `
    import { createWorldsWorker, LabsRoom as Room } from ${source('./worker.ts')};
    import { labsRoomName } from ${source('./labs-realtime/labs-admission.ts')};
    import { LABS_STOP_PATH } from ${source('./labs-realtime/labs-room.ts')};
    const settings = ${JSON.stringify(SETTINGS)};
    function canJoin(actorId, serverId) {
      return (
        (actorId === '${ACTOR}' && serverId === '${SECOND_SERVER}') ||
        (serverId === '${SERVER}' && (actorId === '${ACTOR}' || actorId === '${READ_ONLY_ACTOR}'))
      );
    }
    export class LabsRoom extends Room {
      constructor(ctx, env) {
        const storage = ctx.storage;
        super(ctx, {
          ...env,
          ...settings,
          WORLDS_LABS_PERSISTENCE: {
            async loadSnapshot({ actorId, serverId }) {
              if (!canJoin(actorId, serverId)) throw new Error('Read denied');
              return (await storage.get('document')) ?? { opSeq: '9007199254740992', state: null };
            },
            async appendUpdate({ actorId, serverId, update }) {
              if (actorId !== '${ACTOR}' || !canJoin(actorId, serverId))
                throw new Error('Write denied');
              const prior = await storage.get('document');
              const opSeq = String(BigInt(prior?.opSeq ?? '9007199254740992') + 1n);
              const state = btoa(String.fromCharCode(...update));
              await storage.put('document', { opSeq, state });
              return { opSeq };
            },
          },
        });
      }
    }
    const worker = createWorldsWorker({ checkAccount: async () => true,
      verifyAccess: async ({ actorId, serverId }) =>
        canJoin(actorId, serverId) ? 'member' : null,
    });
    export default {
      fetch(request, env) {
        if (new URL(request.url).pathname !== '/fixture/stop')
          return worker.fetch(request, { ...env, ...settings });
        const rooms = env.WORLDS_LABS_ROOMS;
        const room = rooms.get(rooms.idFromName(labsRoomName('${SERVER}')));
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
    { timeout: 45_000 }
  );
  return readFileSync(scriptPath, 'utf8');
}

type UpgradeResponse = Response & { webSocket: WebSocket | null };
type Runtime = {
  dispatchFetch(url: string, init: RequestInit): Promise<UpgradeResponse>;
  dispose(): Promise<void>;
};

export function createLabsRuntimeFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'worlds-labs-workerd-'));
  const dispose = () => rmSync(directory, { recursive: true, force: true });

  try {
    const require = createRequire(import.meta.resolve('cf/config'));
    const { convertV4MiniflareOptions, Miniflare } = require('miniflare');
    const script = compileFixture(directory);
    let nextStorage = 0;

    return {
      dispose,
      async withRuntime<T>(
        run: (runtime: Runtime) => Promise<T>,
        storage = String(nextStorage++)
      ) {
        const runtime: Runtime = new Miniflare(
          convertV4MiniflareOptions({
            cf: false,
            modules: true,
            script,
            compatibilityDate: '2026-10-19',
            compatibilityFlags: ['nodejs_compat'],
            outboundService(request: Request) {
              if (
                request.url ===
                  `${ORIGIN}/api/v1/workspaces/team/worlds/dashboard` &&
                request.headers.get('cookie') === '__Host-ttr_session=fixture'
              )
                return Response.json({ wsId: SERVER });
              return new Response(null, { status: 403 });
            },
            durableObjects: {
              WORLDS_LABS_ROOMS: { className: 'LabsRoom', useSQLite: true },
            },
            resourcePersistencePath: join(directory, storage),
          })
        );
        try {
          return await run(runtime);
        } finally {
          await runtime.dispose();
        }
      },
      join(runtime: Runtime, actorId = ACTOR, serverId = SERVER) {
        const { token } = createAppSessionToken(
          { targetApp: 'worlds', userId: actorId, expiresInSeconds: 120 },
          { secret: SESSION_SECRET }
        );
        return runtime.dispatchFetch(
          `${ORIGIN}/worlds/api/labs/room?serverId=${serverId}`,
          {
            headers: {
              origin: ORIGIN,
              upgrade: 'websocket',
              cookie: `${WORLDS_SESSION_COOKIE}=${token}`,
            },
          }
        );
      },
      async stop(runtime: Runtime) {
        const grant = await issueLabsAdmission(
          SERVER,
          async () => ({
            id: ACTOR,
            role: 'admin',
            sessionExpiresAt: Math.floor(Date.now() / 1000) + 120,
          }),
          STOP_SECRET,
          Date.now,
          'stop'
        );
        if (!grant) throw new Error('Fixture stop grant was not issued');
        return runtime.dispatchFetch(ORIGIN + '/fixture/stop', {
          method: 'POST',
          headers: { authorization: `Bearer ${grant}` },
        });
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export type LabsRuntimeFixture = ReturnType<typeof createLabsRuntimeFixture>;
