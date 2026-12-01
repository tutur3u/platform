type RoomVoiceMediaEnv = {
  MEET_ROOM_VOICE?: DurableObjectNamespace;
  MEET_ROOM_VOICE_ENABLED?: string;
  MEET_AI_DISABLED?: string;
};

const mediaPath = /^\/room-voice-sfu\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/u;

export function routeRoomVoiceMedia(request: Request, env: RoomVoiceMediaEnv) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/room-voice-sfu/')) return;
  const [, roomKey, sessionKey] = mediaPath.exec(url.pathname) ?? [];
  const namespace = env.MEET_ROOM_VOICE;
  if (
    !roomKey ||
    !sessionKey ||
    !namespace ||
    request.method !== 'GET' ||
    env.MEET_ROOM_VOICE_ENABLED !== 'true' ||
    !['0', 'false'].includes(env.MEET_AI_DISABLED ?? '') ||
    request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
  )
    return new Response(null, { status: 404 });
  return namespace
    .get(namespace.idFromName(roomKey))
    .fetch(
      new Request(`https://room-voice.internal/media/${sessionKey}`, request)
    );
}
