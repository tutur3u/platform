import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { meetRealtimeTokenPayloadSchema } from '../../../packages/realtime/src/meet/primitives';
import { verifyRoomVoiceMedia } from '../../../packages/realtime/src/meet/room-voice-adapter-contracts';
import { roomVoiceAdapter } from './room-voice-adapter';

const voiceId = 'f1ba539a-1410-4c18-88eb-08c92febc987';
const nonce = 'd43f969d-e667-41ef-9942-d280c52b8124';
const env = {
  CLOUDFLARE_REALTIME_APP_ID: 'test-app',
  CLOUDFLARE_REALTIME_APP_SECRET: 'test-app-secret',
  MEET_REALTIME_TOKEN_SECRET: 'test-room-secret',
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '42529372-c669-4833-bb32-2cab1f4ffd83',
};
const token = meetRealtimeTokenPayloadSchema.parse({
  exp: 2_000_000_000,
  limits: {},
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  role: 'host',
  roomId: 'room',
  scopes: ['meet:server', 'meet:live-server'],
  userId: '8b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
});

function ingest(muted: boolean, enabled?: string) {
  const room = {
    fetch: async () => Response.json({ sources: [], voice: { muted } }),
  } as unknown as DurableObjectStub;
  return roomVoiceAdapter(
    new Request('https://realtime.test/room-voice-adapter', {
      method: 'POST',
      body: JSON.stringify({ action: 'ingest', voiceId, nonce }),
    }),
    { ...env, MEET_ROOM_VOICE_ENABLED: enabled },
    token,
    room,
    new Headers()
  );
}

afterEach(() => mock.restore());

test('publishes PCM audio using the Cloudflare adapter ingest contract', async () => {
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      tracks: [{ adapterId: 'output-adapter', sessionId: 'output-session' }],
    })
  );
  const response = await ingest(false);
  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [url, request] = upstream.mock.calls[0];
  expect(url).toBe(
    'https://rtc.live.cloudflare.com/v1/apps/test-app/adapters/websocket/new'
  );
  const payload = JSON.parse(String(request?.body));
  const endpoint = new URL(payload.tracks[0].endpoint);
  expect(endpoint.origin).toBe('wss://meet.tuturuuu.com');
  expect(endpoint.pathname).toBe(`/room-voice-sfu/${token.meetingId}/${nonce}`);
  await expect(
    verifyRoomVoiceMedia(
      env.MEET_REALTIME_TOKEN_SECRET,
      {
        workspaceId: endpoint.searchParams.get('ws'),
        meetingId: token.meetingId,
        voiceId: endpoint.searchParams.get('voice'),
        nonce,
        expiresAt: Number(endpoint.searchParams.get('exp')),
      },
      endpoint.searchParams.get('sig')
    )
  ).resolves.toMatchObject({ voiceId, workspaceId: token.wsId });
  expect(payload).toEqual({
    tracks: [
      {
        location: 'local',
        trackName: `mira-${voiceId}-audio`,
        endpoint: endpoint.href,
        inputCodec: 'pcm',
      },
    ],
  });
  expect(await response.json()).toMatchObject({
    adapterId: 'output-adapter',
    sessionId: 'output-session',
  });
});

test('refuses to allocate an adapter while the room is muted', async () => {
  const upstream = spyOn(globalThis, 'fetch');
  expect((await ingest(true)).status).toBe(409);
  expect(upstream).not.toHaveBeenCalled();
});

test('refuses to allocate an adapter while room voice is disabled', async () => {
  const upstream = spyOn(globalThis, 'fetch');
  expect((await ingest(false, 'false')).status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

test('names the provider refusal behind a 502 without the request details', async () => {
  spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json(
      { tracks: [{ errorCode: 'track_not_found' }] },
      { status: 400 }
    )
  );
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
  expect((await ingest(false)).status).toBe(502);
  expect(warn).toHaveBeenCalledWith('Meet room voice adapter refused', {
    action: 'ingest',
    status: 400,
    errorCode: 'track_not_found',
  });
});

test('opens only the authorized microphone when a room source has a spoken-answer fence', async () => {
  const source = { sessionId: 'publisher', trackName: 'host-audio' };
  const room = {
    fetch: async () =>
      Response.json({
        sources: [{ ...source, spokenFence: 'transcript:1:2:3' }],
        voice: { muted: false },
      }),
  } as unknown as DurableObjectStub;
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ tracks: [{ adapterId: 'mic-adapter' }] })
  );
  const open = (trackName: string) =>
    roomVoiceAdapter(
      new Request('https://realtime.test/room-voice-adapter', {
        method: 'POST',
        body: JSON.stringify({
          action: 'egress',
          voiceId,
          nonce,
          source: { ...source, trackName },
        }),
      }),
      env,
      token,
      room,
      new Headers()
    );
  expect((await open('other-audio')).status).toBe(409);
  expect(upstream).not.toHaveBeenCalled();
  expect((await open(source.trackName)).status).toBe(200);
  const track = JSON.parse(String(upstream.mock.calls[0][1]?.body)).tracks[0];
  expect(track).toMatchObject({
    ...source,
    location: 'remote',
    outputCodec: 'pcm',
  });
  expect(track).not.toHaveProperty('spokenFence');
});
