import { z } from 'zod';
import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import { passesMeetAiOperatorControls } from '../../../packages/realtime/src/meet/ai-workspace-gate';
import type { MeetRoomEnv } from './room-env';

export type VoiceAdapterEnv = Pick<MeetRoomEnv, 'MEET_REALTIME_TOKEN_SECRET'> &
  Partial<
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

const providerId = z.string().regex(/^[a-z0-9_-]{1,128}$/iu);
const source = z.strictObject({
  sessionId: providerId,
  trackName: z.string().min(1).max(256),
});
const create = {
  voiceId: z.uuid(),
  nonce: z.uuid(),
};
const adapterCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('ingest'), ...create }),
  z.strictObject({ action: z.literal('egress'), ...create, source }),
  z.strictObject({
    action: z.literal('close'),
    adapterId: providerId,
    voiceId: z.uuid(),
    closeProof: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
]);
const roomSync = z.object({
  sources: z.array(source),
  voice: z.object({ muted: z.boolean() }),
});
const providerResponse = z.object({
  tracks: z
    .array(
      z.object({
        adapterId: providerId.optional(),
        sessionId: providerId.optional(),
        errorCode: z.string().optional(),
      })
    )
    .length(1),
});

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
  const parsed = adapterCommand.safeParse(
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
      env.MEET_ROOM_VOICE_ENABLED !== 'true' ||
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
    const result = roomSync.safeParse(await grant.json().catch(() => null));
    if (!grant.ok || !result.success || result.data.voice.muted)
      return empty(409);
    const endpoint = `wss://meet.tuturuuu.com/room-voice-sfu/${token.meetingId}/${command.nonce}`;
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
    const result = providerResponse.safeParse(await response.json());
    const adapter = result.success ? result.data.tracks[0] : undefined;
    if (!response.ok || !adapter?.adapterId || adapter.errorCode)
      return empty(502);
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
  } catch {
    return empty(502);
  }
}
