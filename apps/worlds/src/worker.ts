import handler from '@tanstack/react-start/server-entry';
import {
  type WorldsBuild,
  worldsBuild,
  worldsBuildInfoResponse,
} from './build-info.ts';
import { isLabsPagePath, serveLabsPage } from './labs-page.ts';
import { handleWorldsDashboard } from './dashboard/server.ts';
import {
  createLabsRoom,
  LABS_ROOM_PATH,
  LABS_STOP_PATH,
  type LabsPersistence,
} from './labs-realtime/labs-room.ts';
import {
  handleLabsRoomUpgrade,
  LABS_ROOM_INTERNAL_URL,
  LABS_SOCKET_PATH,
  type LabsAccessVerifier,
  type LabsUpgradeEnv,
} from './labs-realtime/labs-upgrade.ts';
import {
  handleLabsScheduledTick,
  type LabsScheduleEnv,
  type LabsSimulationDependencies,
} from './labs-simulation/scheduled-handler.ts';
import {
  WORLDS_APEX_ORIGIN,
  WORLDS_BASE_PATH,
  WORLDS_CALLBACK_PATH,
  WORLDS_LOGIN_PATH,
  WORLDS_LOGOUT_PATH,
  WORLDS_SESSION_STATUS_PATH,
  worldsLabsRedirect,
} from './mount.ts';
import {
  ROOM_PROTOCOL,
  ROOM_SOCKET_PATH,
} from './multiplayer/room-protocol.ts';
import {
  handleRoomUpgrade,
  type WorldsRoomEnv,
} from './multiplayer/room-upgrade.ts';
import {
  hallAccount,
  readCookie,
  resolveWorldsActor,
  WORLDS_SESSION_COOKIE,
  handleWorldsSession,
  handleWorldsSessionStatus,
  isWorldsConsolidationEnabled,
  type WorldsSessionEnv,
} from './session/session.ts';

import { matchesWebAccount } from './session/web-account.ts';
export { WorldRoom } from './multiplayer/room.ts';

const LabsRoomImplementation = createLabsRoom();
type RoomContext = ConstructorParameters<typeof LabsRoomImplementation>[0];
type RoomEnv = ConstructorParameters<typeof LabsRoomImplementation>[1];
type LabsRoomEnv = Omit<
  RoomEnv,
  'WORLDS_LABS_PERSISTENCE' | 'WORLDS_LABS_ORIGIN'
> &
  WorldsSessionEnv & { WORLDS_LABS_PERSISTENCE?: LabsPersistence };

async function unavailablePersistence(): Promise<never> {
  throw new Error('Labs persistence is unavailable');
}

export class LabsRoom extends LabsRoomImplementation {
  constructor(
    ctx: RoomContext,
    private readonly workerEnv: LabsRoomEnv
  ) {
    super(ctx, {
      WORLDS_LABS_ORIGIN: workerEnv.WORLDS_VIEWER_ORIGIN,
      WORLDS_LABS_ADMISSION_SECRET: workerEnv.WORLDS_LABS_ADMISSION_SECRET,
      WORLDS_LABS_STOP_SECRET: workerEnv.WORLDS_LABS_STOP_SECRET,
      WORLDS_LABS_ROOMS: workerEnv.WORLDS_LABS_ROOMS,
      WORLDS_LABS_PERSISTENCE: workerEnv.WORLDS_LABS_PERSISTENCE ?? {
        loadSnapshot: unavailablePersistence,
        appendUpdate: unavailablePersistence,
      },
    });
  }

  override async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.pathname === LABS_STOP_PATH) return super.fetch(request);
    if (
      !isWorldsConsolidationEnabled(this.workerEnv) ||
      url.href !== LABS_ROOM_INTERNAL_URL
    ) {
      return new Response(null, {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    url.pathname = LABS_ROOM_PATH;
    return super.fetch(new Request(url, request));
  }
}

type WorldsWorkerEnv = WorldsRoomEnv & LabsUpgradeEnv & LabsScheduleEnv;
type LabsWorkerDependencies = {
  checkAccount?: typeof matchesWebAccount;
  verifyAccess?: LabsAccessVerifier;
  simulation?: LabsSimulationDependencies;
  build?: WorldsBuild;
};

export function createWorldsWorker(deps: LabsWorkerDependencies = {}) {
  return {
    async fetch(request: Request, env: WorldsWorkerEnv) {
      const { origin, pathname, search } = new URL(request.url);
      let now = Date.now();
      const checkAccount = deps.checkAccount ?? matchesWebAccount;
      if (
        origin === WORLDS_APEX_ORIGIN &&
        (pathname === WORLDS_SESSION_STATUS_PATH ||
          pathname === ROOM_SOCKET_PATH ||
          (pathname === LABS_SOCKET_PATH &&
            isWorldsConsolidationEnabled(env))) &&
        resolveWorldsActor(request, env, now)
      ) {
        const token = readCookie(request, WORLDS_SESSION_COOKIE);
        const match = token ? await checkAccount(request, token) : false;
        now = Date.now();
        if (match !== true)
          return new Response(null, {
            status: match === false ? 401 : 503,
            headers: { 'Cache-Control': 'no-store' },
          });
      }
      if (
        pathname === WORLDS_LOGIN_PATH ||
        pathname === WORLDS_CALLBACK_PATH ||
        pathname === WORLDS_LOGOUT_PATH ||
        (origin === env.WORLDS_VIEWER_ORIGIN &&
          origin !== WORLDS_APEX_ORIGIN &&
          (pathname === '/login' || pathname === '/verify-token'))
      )
        return handleWorldsSession(request, env, checkAccount);
      if (pathname === WORLDS_SESSION_STATUS_PATH)
        return handleWorldsSessionStatus(request, env, now);
      if (pathname === ROOM_SOCKET_PATH) {
        if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
          const account = hallAccount(request, env, now);
          const offered = request.headers
            .get('sec-websocket-protocol')
            ?.split(',')
            .map((value) => value.trim());
          if (
            origin !== WORLDS_APEX_ORIGIN ||
            !account ||
            offered?.length !== 2 ||
            offered[0] !== ROOM_PROTOCOL ||
            offered[1] !== account.binding
          )
            return new Response(null, { status: 401 });
        }
        return handleRoomUpgrade(request, env);
      }
      if (pathname === LABS_SOCKET_PATH)
        return handleLabsRoomUpgrade(request, env, deps.verifyAccess);
      if (pathname === `${WORLDS_BASE_PATH}/api/build-info`) {
        return worldsBuildInfoResponse(
          deps.build ?? worldsBuild(),
          request.method
        );
      }
      const labsPath = worldsLabsRedirect(pathname);
      if (labsPath)
        return new Response(null, {
          status: 308,
          headers: { Location: labsPath + search },
        });
      if (isLabsPagePath(pathname)) {
        if (!isWorldsConsolidationEnabled(env)) {
          // Only the canonical page can show the public, data-free feature gate.
          if (/^\/worlds\/labs\/?$/u.test(pathname))
            return handler.fetch(request);
          return new Response(null, {
            status: 404,
            headers: { 'Cache-Control': 'no-store' },
          });
        }
        return serveLabsPage(request, () => handler.fetch(request));
      }
      const dashboard = handleWorldsDashboard(request);
      if (dashboard) return dashboard;
      return handler.fetch(request);
    },
    scheduled(
      controller: { scheduledTime: number },
      env: WorldsWorkerEnv,
      ctx: { waitUntil(promise: Promise<unknown>): void }
    ) {
      ctx.waitUntil(handleLabsScheduledTick(controller, env, deps.simulation));
    },
  };
}

export default createWorldsWorker();
