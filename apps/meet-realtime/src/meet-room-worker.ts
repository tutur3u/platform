import { serializeJsonHeader } from '../../../packages/realtime/src/core/json-header';
import { MEET_EXTERNAL_CLASS_SCOPE } from '../../../packages/realtime/src/meet/external-class-room';
import { verifyMeetRealtimeToken } from '../../../packages/realtime/src/meet/token';
import type { MeetRoomEnv } from './room-env';
import { roomVoiceAdapter, type VoiceAdapterEnv } from './room-voice-adapter';

export async function meetRoomRequest(
  request: Request,
  url: URL,
  env: Pick<MeetRoomEnv, 'MEET_ROOM' | 'MEET_REALTIME_TOKEN_SECRET'> &
    VoiceAdapterEnv
): Promise<Response> {
  const roomStateRequest =
    (url.pathname === '/room-state' &&
      ['GET', 'PATCH'].includes(request.method)) ||
    (['/room-device', '/room-service', '/room-voice-adapter'].includes(
      url.pathname
    ) &&
      request.method === 'POST');
  if (url.pathname !== '/realtime' && !roomStateRequest) {
    return new Response('Not found', { status: 404 });
  }

  if (!roomStateRequest && request.headers.get('Upgrade') !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426 });
  }

  const token = verifyMeetRealtimeToken(
    roomStateRequest
      ? (request.headers
          .get('Authorization')
          ?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? '')
      : (url.searchParams.get('token') ?? ''),
    env.MEET_REALTIME_TOKEN_SECRET
  );
  if (!token) return new Response('Unauthorized', { status: 401 });

  if (
    url.pathname === '/room-service'
      ? !token.scopes.includes('meet:server')
      : token.scopes.includes(MEET_EXTERNAL_CLASS_SCOPE)
  ) {
    return new Response('Forbidden', { status: 403 });
  }

  // The signed room id owns routing for the verified ticket.
  const room = env.MEET_ROOM.get(env.MEET_ROOM.idFromName(token.roomId));
  const headers = new Headers(request.headers);
  headers.set('x-meet-token', serializeJsonHeader(token));
  if (url.pathname === '/room-voice-adapter')
    return roomVoiceAdapter(request, env, token, room, headers);
  return room.fetch(new Request(request, { headers }));
}
