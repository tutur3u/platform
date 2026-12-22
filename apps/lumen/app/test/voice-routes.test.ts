import { afterEach, describe, expect, test } from 'bun:test';
import type { AuditInput } from '../src/audit/store';
import { LumenError } from '../src/errors';
import type { Fetch } from '../src/net/pinned-fetch';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { voiceRoutes, type VoiceServices } from '../src/server/voice-routes';
import { liveConfig, liveFailure } from '../src/voice/gemini-live';
import { LIVE_CHUNK_BYTES } from '../src/voice/types';
import { eventReader, fakeLive, pcm } from './fixtures/voice-live';
import { canaryKey } from './helpers';

const KEY = canaryKey();
const LIVE = { consent: true, voice: 'Kore', language: 'vi' };
const CLIP = { consent: true, audio: pcm(64), mime: 'audio/wav', style: 'smart', language: 'auto' };
const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function serve(options: Partial<VoiceServices> & { key?: string | null } = {}) {
  const audit: AuditInput[] = [];
  const usage: unknown[][] = [];
  const { key = KEY, ...services } = options;
  let reads = 0;
  const voice = voiceRoutes({
    secrets: { get: async () => { reads += 1; return key; } },
    usage: { record: (...given) => { usage.push(given); return { inputTokens: null, outputTokens: null, totalTokens: null, costUsd: null }; } },
    audit: (event) => { audit.push(event); },
    connect: async () => { throw new Error('No connection expected'); },
    fetch: async () => { throw new Error('No request expected'); },
    ...services,
  });
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: voice.routes, assets: {} });
  cleanups.push(() => { voice.close(); server.stop(true); });
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}, signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${server.port}/api/voice/${path}`, {
      method: 'POST', signal, body: JSON.stringify(body), headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json', ...headers },
    });
  return { post, audit, usage, voice, reads: () => reads };
}

async function talk(options: Partial<VoiceServices> = {}) {
  const google = fakeLive();
  const app = serve({ connect: google.connect, ...options });
  const response = await app.post('live', LIVE);
  expect(response.status).toBe(200);
  const events = eventReader(response);
  const ready = await events.next();
  if (ready?.type !== 'ready') throw new Error('Expected ready');
  return { ...app, google, events, id: ready.id };
}

const interaction = (text: string, extra: object = {}) => Response.json({
  status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
  usage: { total_input_tokens: 50, total_output_tokens: 7, total_tokens: 57 }, ...extra,
});

describe('consent and access', () => {
  test('nothing is read or sent without consent in that request', async () => {
    const google = fakeLive();
    const app = serve({ connect: google.connect });
    for (const consent of [undefined, false, 'true', 1]) {
      for (const [path, body] of [['live', LIVE], ['transcribe', CLIP]] as const) {
        const response = await app.post(path, { ...body, consent });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'voice_consent_required' });
      }
    }
    expect(google.calls).toHaveLength(0);
    expect(app.reads()).toBe(0);
    expect(app.usage).toHaveLength(0);
  });

  test('uses the session token and origin checks of the local API', async () => {
    const google = fakeLive();
    const app = serve({ connect: google.connect });
    expect((await app.post('live', LIVE, { [TOKEN_HEADER]: 'wrong' })).status).toBe(401);
    expect((await app.post('live', LIVE, { origin: 'https://attacker.example' })).status).toBe(403);
    expect(google.calls).toHaveLength(0);
  });

  test('a missing key stops before any connection and frees the slot', async () => {
    const google = fakeLive();
    const app = serve({ connect: google.connect, key: null });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await (await app.post('live', LIVE)).json()).toMatchObject({ error: 'key_missing' });
      expect(await (await app.post('transcribe', CLIP)).json()).toMatchObject({ error: 'key_missing' });
    }
    expect(google.calls).toHaveLength(0);
    expect(app.usage).toHaveLength(0);
  });

  test('refuses a voice or language that is not listed', async () => {
    const app = serve();
    for (const change of [{ voice: 'Nobody' }, { language: 'auto' }]) {
      expect((await app.post('live', { ...LIVE, ...change })).status).toBe(400);
    }
  });
});

describe('live talk', () => {
  test('relays both directions and never shows the key', async () => {
    const { post, google, events, id, audit, usage } = await talk();
    expect(google.calls).toEqual([{ apiKey: KEY, voice: 'Kore', language: 'vi' }]);
    expect((await post(`live/${id}/audio`, { seq: 0, data: pcm(3200) })).status).toBe(200);
    expect((await post(`live/${id}/audio`, { seq: 1, data: pcm(320) })).status).toBe(200);
    expect(google.sent).toEqual([pcm(3200), pcm(320)]);

    // One server message can carry several parts.
    google.say({
      serverContent: {
        inputTranscription: { text: 'xin chào' },
        modelTurn: { parts: [{ text: 'a thought' }, { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }, { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'BBBB' } }] },
        outputTranscription: { text: `Key ${KEY}` },
      },
      usageMetadata: { promptTokenCount: 1, responseTokenCount: 1, totalTokenCount: 2 },
    });
    google.say({ serverContent: { interrupted: true } });
    google.say({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 10, responseTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 35 } });
    expect([await events.next(), await events.next(), await events.next(), await events.next(), await events.next(), await events.next()]).toEqual([
      { type: 'heard', text: 'xin chào' }, { type: 'audio', data: 'AAAA' }, { type: 'audio', data: 'BBBB' },
      { type: 'said', text: 'Key [redacted]' }, { type: 'interrupted' }, { type: 'turn' },
    ]);

    expect((await post(`live/${id}/stop`)).status).toBe(200);
    expect(await events.next()).toEqual({ type: 'end', reason: 'stopped' });
    expect(await events.next()).toBeUndefined();
    expect(google.state.closed).toBe(1);
    expect(usage).toHaveLength(1);
    expect(usage[0]!.slice(0, 4)).toEqual(['ask', 'google', 'gemini-4-live', { inputTokens: 10, outputTokens: 25, totalTokens: 35 }]);
    // One event for the talk, none for its audio.
    expect(audit).toEqual([{ actor: 'user', action: 'voice.live', outcome: 'stopped' }]);
    expect((await post(`live/${id}/audio`, { seq: 2, data: pcm(320) })).status).toBe(409);
  });

  test('refuses audio that is out of order, malformed, oversized or faster than speech', async () => {
    const { post, google, id } = await talk();
    const send = async (seq: unknown, data: unknown) => (await post(`live/${id}/audio`, { seq, data })).status;
    expect(await send(1, pcm(320))).toBe(400);
    expect(await send(0, 'not base64!')).toBe(400);
    expect(await send(0, pcm(321))).toBe(400);
    expect(await send(0, pcm(LIVE_CHUNK_BYTES + 2))).toBe(400);
    expect(await send(0, pcm(LIVE_CHUNK_BYTES * 2))).toBe(413);
    expect((await post('live/another/audio', { seq: 0, data: pcm(320) })).status).toBe(409);
    expect(google.sent).toHaveLength(0);
    let refused = 0;
    for (let seq = 0; seq < 20 && !refused; seq += 1) if (await send(seq, pcm(LIVE_CHUNK_BYTES)) === 413) refused = seq;
    expect(refused).toBeGreaterThan(5);
  });

  test('runs one talk at a time, and the next can start after it ends', async () => {
    const { post, google, id, events } = await talk();
    expect(await (await post('live', LIVE)).json()).toMatchObject({ error: 'voice_busy' });
    await post(`live/${id}/stop`);
    await events.next();
    const next = eventReader(await post('live', LIVE));
    expect(await next.next()).toMatchObject({ type: 'ready' });
    expect(google.calls).toHaveLength(2);
  });

  test('closes Google\'s side when the page leaves', async () => {
    const google = fakeLive();
    const app = serve({ connect: google.connect });
    const page = new AbortController();
    const events = eventReader(await app.post('live', LIVE, {}, page.signal));
    await events.next();
    page.abort();
    for (let wait = 0; wait < 100 && !google.state.closed; wait += 1) await Bun.sleep(10);
    expect(google.state.closed).toBe(1);
    expect(app.audit.at(-1)?.outcome).toBe('stopped');
  });

  test('ends at the time limit, when audio stops, and when Google says it will disconnect', async () => {
    const limit = await talk({ limits: { maxMs: 30 } });
    expect(await limit.events.next()).toEqual({ type: 'end', reason: 'limit' });
    const idle = await talk({ limits: { idleMs: 30 } });
    expect(await idle.events.next()).toEqual({ type: 'end', reason: 'idle' });
    const leaving = await talk();
    leaving.google.say({ goAway: { timeLeft: '50s' } });
    expect(await leaving.events.next()).toEqual({ type: 'end', reason: 'limit' });
    for (const { google } of [limit, idle, leaving]) expect(google.state.closed).toBe(1);
  });

  test('mute tells Google the audio stopped and waits longer before ending', async () => {
    const { post, google, id, events } = await talk({ limits: { idleMs: 300, mutedMs: 5_000, pingMs: 600 } });
    expect((await post(`live/${id}/mute`)).status).toBe(200);
    expect(google.state.muted).toBe(1);
    expect(await events.next()).toEqual({ type: 'ping' });
  });

  test('a connection that is accepted too late is closed, not used', async () => {
    const google = fakeLive({ hold: true });
    const app = serve({ connect: google.connect, limits: { connectMs: 30 } });
    const events = eventReader(await app.post('live', LIVE));
    expect(await events.next()).toEqual({ type: 'error', code: 'provider_timeout' });
    google.accept();
    await Bun.sleep(5);
    expect(google.state.closed).toBe(1);
    // Google never accepted it in time, so no use is recorded.
    expect(app.usage).toHaveLength(0);
  });

  test('a failure reaches the page as a code only', async () => {
    const google = fakeLive({ reject: new Error(`wss://host/?key=${KEY} refused`) });
    const app = serve({ connect: google.connect });
    expect(await (await app.post('live', LIVE)).text()).toBe('{"type":"error","code":"provider_error"}\n');
    const coded = fakeLive({ reject: new LumenError('provider_auth', 502) });
    expect(await (await serve({ connect: coded.connect }).post('live', LIVE)).text()).toBe('{"type":"error","code":"provider_auth"}\n');
  });

  test('maps Google\'s reasons and asks for audio with transcripts', () => {
    expect(liveFailure('API key not valid. Please pass a valid API key.')).toBe('provider_auth');
    expect(liveFailure('You exceeded your current quota')).toBe('provider_rate_limited');
    expect(liveFailure('models/x is not found for API version v1beta')).toBe('provider_model_not_found');
    expect(liveFailure(`failed: wss://host/?key=${KEY}`)).toBe('provider_error');
    expect(liveConfig({ voice: 'Puck', language: 'en' })).toMatchObject({
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } }, languageCode: 'en-US' },
      inputAudioTranscription: {}, outputAudioTranscription: {},
    });
  });
});

describe('transcription', () => {
  test('sends one unstored request to Google and returns the text', async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const google: Fetch = async (url, init) => { requests.push({ url: String(url), init: init! }); return interaction(' Xin chào \n'); };
    const app = serve({ fetch: google });
    const response = await app.post('transcribe', { ...CLIP, language: 'vi' });
    expect(await response.json()).toEqual({ text: 'Xin chào' });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    expect(new Headers(requests[0]!.init.headers).get('x-goog-api-key')).toBe(KEY);
    expect(requests[0]!.init.redirect).toBe('error');
    expect(JSON.parse(String(requests[0]!.init.body))).toEqual({
      model: 'gemini-transcribe-1', store: false, input: [{ type: 'audio', data: CLIP.audio, mime_type: 'audio/wav' }],
      generation_config: { transcription_config: { language_codes: ['vi-VN'], mode: { type: 'smart' } } },
    });
    expect(app.usage[0]!.slice(0, 4)).toEqual(['ingest', 'google', 'gemini-transcribe-1', { inputTokens: 50, outputTokens: 7, totalTokens: 57 }]);
    expect(app.audit).toEqual([{ actor: 'user', action: 'voice.transcribe', outcome: 'accepted' }]);
  });

  test('drops Google\'s error text and refuses empty or cut-short transcripts', async () => {
    const cases: [Response, string][] = [
      [new Response(`bad key ${KEY}`, { status: 403 }), 'provider_auth'],
      [new Response('slow down', { status: 429 }), 'provider_rate_limited'],
      [new Response('bad audio', { status: 400 }), 'voice_audio_rejected'],
      [interaction('  '), 'voice_no_speech'],
      [interaction('half', { status: 'incomplete' }), 'provider_error'],
      [new Response('not json'), 'provider_error'],
    ];
    for (const [answer, code] of cases) {
      const response = await serve({ fetch: async () => answer }).post('transcribe', CLIP);
      expect(response.ok).toBe(false);
      expect(await response.json()).toEqual({ error: code });
    }
  });

  test('refuses other file types and a second request at the same time', async () => {
    let finish = () => {};
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    let started = () => {};
    const running = new Promise<void>((resolve) => { started = resolve; });
    const app = serve({ fetch: async () => { started(); await waiting; return interaction('ok'); } });
    expect((await app.post('transcribe', { ...CLIP, mime: 'video/mp4' })).status).toBe(400);
    const first = app.post('transcribe', CLIP);
    await running;
    expect(await (await app.post('transcribe', CLIP)).json()).toMatchObject({ error: 'voice_busy' });
    finish();
    expect((await first).status).toBe(200);
  });
});
