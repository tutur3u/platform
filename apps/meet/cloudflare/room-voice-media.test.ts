import { expect, it, vi } from 'vitest';
import { signRoomVoiceMedia } from '../../../packages/realtime/src/meet/room-voice-adapter-contracts';
import { routeRoomVoiceMedia } from './room-voice-media';

const secret = 'synthetic-media-secret';
const workspaceId = '39120000-0000-4000-8000-0000000000b1';
const meetingId = '39120000-0000-4000-8000-0000000000b2';
const voiceId = '39120000-0000-4000-8000-0000000000b3';
const nonce = '39120000-0000-4000-8000-0000000000b4';
const pathname = `/room-voice-sfu/${meetingId}/${nonce}`;
const input = { workspaceId, meetingId, voiceId, nonce };

function fixture() {
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  const get = vi.fn(() => ({ fetch }));
  const idFromName = vi.fn((id: string) => id);
  const env = {
    MEET_ROOM_VOICE: { idFromName, get } as unknown as DurableObjectNamespace,
    MEET_ROOM_VOICE_ENABLED: 'true',
    MEET_REALTIME_TOKEN_SECRET: secret,
    MEET_AI_DISABLED: 'false',
    // The protected list names workspaces where Mira never runs.
    MEET_AI_PROTECTED_WORKSPACE_IDS: '39120000-0000-4000-8000-0000000000ff',
  };
  return { fetch, get, idFromName, env };
}

function request(query: Record<string, string>) {
  const url = new URL(pathname, 'https://meet.tuturuuu.com');
  url.search = new URLSearchParams(query).toString();
  return new Request(url, { headers: { Upgrade: 'websocket' } });
}

it('rejects expired, missing and tampered SFU grants before touching the DO', async () => {
  const { env, get, idFromName } = fixture();
  const valid = await signRoomVoiceMedia(secret, input);
  const expired = await signRoomVoiceMedia(secret, input, Date.now() - 31_000);
  for (const query of [{}, expired, { ...valid, voice: meetingId }]) {
    const response = await routeRoomVoiceMedia(request(query), env, pathname);
    expect(response?.status).toBe(404);
  }
  expect(idFromName).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

it('routes a verified grant only to its own meeting and voice session', async () => {
  const { env, fetch, idFromName } = fixture();
  const query = await signRoomVoiceMedia(secret, input);
  const response = await routeRoomVoiceMedia(request(query), env, pathname);
  expect(response?.status).toBe(204);
  expect(idFromName).toHaveBeenCalledExactlyOnceWith(meetingId);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      url: `https://room-voice.internal/media/${voiceId}/${nonce}`,
    })
  );
});
