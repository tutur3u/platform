import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import { verifyRoomVoiceMedia } from '../../../packages/realtime/src/meet/room-voice-adapter-contracts';

type RoomVoiceMediaEnv = {
  MEET_ROOM_VOICE?: DurableObjectNamespace;
  MEET_ROOM_VOICE_ENABLED?: string;
  MEET_REALTIME_TOKEN_SECRET?: string;
  MEET_AI_DISABLED?: string;
  MEET_AI_DISABLED_WORKSPACE_IDS?: string;
  MEET_AI_PROTECTED_WORKSPACE_IDS?: string;
};

const mediaPath = /^\/room-voice-sfu\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/u;

export async function routeRoomVoiceMedia(
  request: Request,
  env: RoomVoiceMediaEnv,
  pathname: string
) {
  if (!pathname.startsWith('/room-voice-sfu/')) return;
  const [, roomKey, sessionKey] = mediaPath.exec(pathname) ?? [];
  const namespace = env.MEET_ROOM_VOICE;
  const deny = () => new Response(null, { status: 404 });
  if (
    !roomKey ||
    !sessionKey ||
    !namespace ||
    !env.MEET_REALTIME_TOKEN_SECRET ||
    request.method !== 'GET' ||
    env.MEET_ROOM_VOICE_ENABLED !== 'true' ||
    request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
  )
    return deny();
  const query = new URL(request.url).searchParams;
  const grant = await verifyRoomVoiceMedia(
    env.MEET_REALTIME_TOKEN_SECRET,
    {
      meetingId: roomKey,
      nonce: sessionKey,
      workspaceId: query.get('ws'),
      voiceId: query.get('voice'),
      expiresAt: Number(query.get('exp')),
    },
    query.get('sig')
  );
  if (!grant || !passesMeetAiOperatorControls(grant.workspaceId, env))
    return deny();
  return namespace
    .get(namespace.idFromName(grant.meetingId))
    .fetch(
      new Request(
        `https://room-voice.internal/media/${grant.voiceId}/${grant.nonce}`,
        request
      )
    );
}
