import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import { passesMeetAiOperatorControls } from '../../../packages/realtime/src/meet/ai-workspace-gate';
import { isMeetRoomVoiceEnabled } from '../../../packages/realtime/src/meet/room-mira-voice';
import {
  roomVoiceAdapterCommand,
  roomVoiceAdapterResponse,
  roomVoiceAdapterSync,
  signRoomVoiceMedia,
} from '../../../packages/realtime/src/meet/room-voice-adapter-contracts';
import type { MeetRoomEnv } from './room-env';

export type VoiceAdapterEnv = Pick<
  MeetRoomEnv,
  'MEET_REALTIME_TOKEN_SECRET'
> & { MEET_ROOM_VOICE_MEDIA_ORIGIN?: string } & Partial<
    Pick<
      MeetRoomEnv,
      | 'CLOUDFLARE_REALTIME_APP_ID'
      | 'CLOUDFLARE_REALTIME_APP_SECRET'
      | 'CLOUDFLARE_REALTIME_API_BASE_URL'
      | 'MEET_ROOM_VOICE_ENABLED'
      | 'MEET_AI_DISABLED'
      | 'MEET_AI_DISABLED_WORKSPACE_IDS'
      | 'MEET_AI_PROTECTED_WORKSPACE_IDS'
    >
  >;

async function adapterProofKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function adapterOwner(roomId: string, voiceId: string, adapterId: string) {
  return new TextEncoder().encode(
    JSON.stringify(['meet-room-voice', roomId, voiceId, adapterId])
  );
}

export async function roomVoiceAdapter(
  request: Request,
  env: VoiceAdapterEnv,
  token: MeetRealtimeTokenPayload,
  room: DurableObjectStub,
  roomHeaders: Headers
) {
  const empty = (status: number) => new Response(null, { status });
  if (
    !token.scopes.includes('meet:live-server') ||
    token.eventRoom?.mira === false
  )
    return empty(404);
  const parsed = roomVoiceAdapterCommand.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return empty(400);
  const command = parsed.data;
  let track: unknown;
  if (command.action === 'close') {
    const proof = Uint8Array.from(
      command.closeProof.match(/../gu) ?? [],
      (value) => Number.parseInt(value, 16)
    );
    if (
      !(await crypto.subtle.verify(
        'HMAC',
        await adapterProofKey(env.MEET_REALTIME_TOKEN_SECRET),
        proof,
        adapterOwner(token.roomId, command.voiceId, command.adapterId)
      ))
    )
      return empty(404);
    track = { adapterId: command.adapterId };
  } else {
    if (
      !isMeetRoomVoiceEnabled(env.MEET_ROOM_VOICE_ENABLED) ||
      !passesMeetAiOperatorControls(token.wsId, env)
    )
      return empty(404);
    const grant = await room.fetch('https://meet.internal/room-service', {
      method: 'POST',
      headers: roomHeaders,
      body: JSON.stringify({
        action: 'sync',
        scope: 'meeting-voice',
        sessionId: command.voiceId,
      }),
    });
    const result = roomVoiceAdapterSync.safeParse(
      await grant.json().catch(() => null)
    );
    if (!grant.ok || !result.success || result.data.voice.muted)
      return empty(409);
    const mediaBase = new URL(
      env.MEET_ROOM_VOICE_MEDIA_ORIGIN ?? 'https://meet.tuturuuu.com'
    );
    if (
      mediaBase.username ||
      mediaBase.password ||
      mediaBase.search ||
      mediaBase.hash ||
      (mediaBase.protocol !== 'https:' &&
        !(
          mediaBase.protocol === 'http:' &&
          ['localhost', '127.0.0.1'].includes(mediaBase.hostname)
        ))
    )
      return empty(503);
    mediaBase.protocol = mediaBase.protocol === 'https:' ? 'wss:' : 'ws:';
    mediaBase.pathname = `${mediaBase.pathname.replace(/\/$/u, '')}/room-voice-sfu/${token.meetingId}/${command.nonce}`;
    mediaBase.search = new URLSearchParams(
      await signRoomVoiceMedia(env.MEET_REALTIME_TOKEN_SECRET, {
        workspaceId: token.wsId,
        meetingId: token.meetingId,
        voiceId: command.voiceId,
        nonce: command.nonce,
      })
    ).toString();
    const endpoint = mediaBase.toString();
    if (command.action === 'egress') {
      const { sessionId, trackName } = command.source;
      if (
        !result.data.sources.some(
          (source) =>
            source.sessionId === sessionId && source.trackName === trackName
        )
      )
        return empty(409);
      track = {
        location: 'remote',
        sessionId,
        trackName,
        endpoint,
        outputCodec: 'pcm',
      };
    } else {
      track = {
        location: 'local',
        trackName: `mira-${command.voiceId}-audio`,
        endpoint,
        inputCodec: 'pcm',
      };
    }
  }
  if (!env.CLOUDFLARE_REALTIME_APP_ID || !env.CLOUDFLARE_REALTIME_APP_SECRET)
    return empty(503);
  const appId = encodeURIComponent(env.CLOUDFLARE_REALTIME_APP_ID);
  const method = command.action === 'close' ? 'close' : 'new';
  const baseUrl =
    env.CLOUDFLARE_REALTIME_API_BASE_URL?.replace(/\/+$/u, '') ||
    'https://rtc.live.cloudflare.com/v1';
  try {
    const response = await fetch(
      `${baseUrl}/apps/${appId}/adapters/websocket/${method}`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.CLOUDFLARE_REALTIME_APP_SECRET}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ tracks: [track] }),
        redirect: 'manual',
        signal: AbortSignal.timeout(6_000),
      }
    );
    const result = roomVoiceAdapterResponse.safeParse(await response.json());
    const adapter = result.success ? result.data.tracks[0] : undefined;
    if (!response.ok || !adapter?.adapterId || adapter.errorCode) {
      // Fixed provider codes only; they name why Mira could not hear a track.
      console.warn('Meet room voice adapter refused', {
        action: command.action,
        status: response.status,
        errorCode: adapter?.errorCode?.slice(0, 64) ?? null,
      });
      return empty(502);
    }
    if (command.action === 'close')
      return empty(adapter.adapterId === command.adapterId ? 204 : 502);
    const proof = await crypto.subtle.sign(
      'HMAC',
      await adapterProofKey(env.MEET_REALTIME_TOKEN_SECRET),
      adapterOwner(token.roomId, command.voiceId, adapter.adapterId)
    );
    return Response.json(
      {
        adapterId: adapter.adapterId,
        closeProof: Array.from(new Uint8Array(proof), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join(''),
        ...(adapter.sessionId ? { sessionId: adapter.sessionId } : {}),
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    console.warn('Meet room voice adapter request failed', {
      action: command.action,
      errorClass: error instanceof Error ? error.name : typeof error,
    });
    return empty(502);
  }
}
