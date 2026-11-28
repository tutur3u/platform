import handler from '@tanstack/react-start/server-entry';
import {
  WORLDS_APEX_ORIGIN,
  WORLDS_BASE_PATH,
  WORLDS_CALLBACK_PATH,
  WORLDS_LOGIN_PATH,
  WORLDS_LOGOUT_PATH,
  worldsLabsRedirect,
} from './mount.ts';
import { ROOM_SOCKET_PATH } from './multiplayer/room-protocol.ts';
import {
  handleRoomUpgrade,
  type WorldsRoomEnv,
} from './multiplayer/room-upgrade.ts';
import { handleWorldsSession } from './session/session.ts';

export { WorldRoom } from './multiplayer/room.ts';

export default {
  fetch(request: Request, env: WorldsRoomEnv) {
    const { origin, pathname, search } = new URL(request.url);
    if (
      pathname === WORLDS_LOGIN_PATH ||
      pathname === WORLDS_CALLBACK_PATH ||
      pathname === WORLDS_LOGOUT_PATH ||
      (origin === env.WORLDS_VIEWER_ORIGIN &&
        origin !== WORLDS_APEX_ORIGIN &&
        (pathname === '/login' || pathname === '/verify-token'))
    )
      return handleWorldsSession(request, env);
    if (pathname === ROOM_SOCKET_PATH) return handleRoomUpgrade(request, env);
    if (pathname === `${WORLDS_BASE_PATH}/api/build-info`) {
      return Response.json(
        { app: 'worlds', basePath: WORLDS_BASE_PATH, ok: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const labsPath = worldsLabsRedirect(pathname);
    if (labsPath)
      return new Response(null, {
        status: 308,
        headers: { Location: labsPath + search },
      });
    return handler.fetch(request);
  },
};
