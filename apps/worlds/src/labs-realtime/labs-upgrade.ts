import { WORLDS_BASE_PATH } from '../mount.ts';
import {
  isWorldsConsolidationEnabled,
  resolveWorldsActor,
  type WorldsSessionEnv,
} from '../session/session.ts';
import {
  isLabsId,
  issueLabsAdmission,
  labsRoomName,
  type LabsRole,
} from './labs-admission.ts';

export const LABS_SOCKET_PATH = `${WORLDS_BASE_PATH}/api/labs/room`;
export const LABS_ROOM_INTERNAL_URL = 'https://worlds-labs-room.internal/room';

type ObjectId = { toString(): string };
export type LabsUpgradeEnv = WorldsSessionEnv & {
  WORLDS_LABS_ADMISSION_SECRET?: string;
  WORLDS_LABS_ROOMS?: {
    idFromName(name: string): ObjectId;
    get(id: ObjectId): { fetch(request: Request): Promise<Response> };
  };
};

export type LabsAccessVerifier = (scope: {
  actorId: string;
  serverId: string;
}) => Promise<LabsRole | null>;

function reject(status: number) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function handleLabsRoomUpgrade(
  request: Request,
  env: LabsUpgradeEnv,
  verifyAccess?: LabsAccessVerifier,
  clock = Date.now
) {
  if (!isWorldsConsolidationEnabled(env)) return reject(404);
  const url = new URL(request.url);
  if (url.pathname !== LABS_SOCKET_PATH) return reject(404);
  if (
    request.method !== 'GET' ||
    request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
  )
    return reject(426);
  if (
    url.origin !== env.WORLDS_VIEWER_ORIGIN ||
    request.headers.get('origin') !== url.origin
  )
    return reject(403);

  const serverId = url.searchParams.get('serverId');
  if (url.searchParams.size !== 1 || !isLabsId(serverId)) return reject(400);

  const {
    TUTURUUU_APP_COORDINATION_SECRET: sessionSecret,
    WORLDS_LABS_ADMISSION_SECRET: roomSecret,
    WORLDS_LABS_ROOMS: rooms,
  } = env;
  if (
    !sessionSecret?.trim() ||
    !roomSecret?.trim() ||
    new TextEncoder().encode(roomSecret).length < 32 ||
    !rooms
  )
    return reject(503);

  const actor = resolveWorldsActor(request, env, clock());
  if (!actor) return reject(401);
  if (!verifyAccess) return reject(403);

  try {
    const grant = await issueLabsAdmission(
      serverId,
      async () => {
        const role = await verifyAccess({ actorId: actor.id, serverId });
        return role ? { ...actor, role } : null;
      },
      roomSecret,
      clock
    );
    if (!grant) return reject(403);

    const headers = new Headers({
      upgrade: 'websocket',
      origin: url.origin,
      authorization: `Bearer ${grant}`,
    });
    for (const name of [
      'connection',
      'sec-websocket-key',
      'sec-websocket-version',
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const room = rooms.get(rooms.idFromName(labsRoomName(serverId)));
    const response = await room.fetch(
      new Request(LABS_ROOM_INTERNAL_URL, { headers, redirect: 'manual' })
    );
    if (response.status === 101) return response;
    await response.body?.cancel();
    return reject(response.status);
  } catch {
    return reject(503);
  }
}
