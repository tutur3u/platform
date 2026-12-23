import { afterEach, describe, expect, test } from 'bun:test';
import { LumenError } from '../src/errors';
import type { Fetch } from '../src/net/pinned-fetch';
import { TOKEN_HEADER } from '../src/server/server';
import type { VoiceServices } from '../src/server/voice-routes';
import { plainInstruction } from '../src/live-talk/prompt';
import { agreeNearby } from '../src/live-talk/switch';
import { LIVE_CHUNK_BYTES } from '../src/voice/types';
import { eventReader, fakeLive, pcm, serveVoice } from './fixtures/voice-live';
import { canaryKey } from './helpers';
import { talk as chatWith } from './talk';

const KEY = canaryKey();
const LIVE = { consent: true, voice: 'Kore', language: 'vi' };
const CLIP = { consent: true, audio: pcm(64), mime: 'audio/wav', style: 'smart', language: 'auto' };
const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

const serve = ({ key = KEY, ...services }: Partial<VoiceServices> & { key?: string | null } = {}) => serveVoice(cleanups, key, services);

/** A project in which the person confirmed that a natural talk can hear people nearby. */
function confirmed() {
  const { app, chats } = chatWith(cleanups);
  agreeNearby(app.store);
  return { store: app.store, chat: chats };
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

test('the button opens one fixed page of System Settings, and says when it cannot', async () => {
  let opened = 0;
  const app = serve({ openSettings: async () => { opened += 1; return opened === 1 ? 0 : 1; } });
  expect((await app.post('microphone-settings', {}, { [TOKEN_HEADER]: 'wrong' })).status).toBe(401);
  expect(opened).toBe(0);
  expect((await app.post('microphone-settings', { url: 'https://example.com' })).status).toBe(200);
  const failed = await app.post('microphone-settings');
  expect([failed.status, (await failed.json()).error]).toEqual([502, 'voice_settings_closed']);
  expect(app.reads()).toBe(0);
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
    expect(google.calls).toEqual([{ apiKey: KEY, voice: 'Kore', language: 'vi', style: 'turns', instruction: plainInstruction('vi'), tools: [] }]);
    expect((await post(`live/${id}/audio`, { seq: 0, data: pcm(3200) })).status).toBe(200);
    expect((await post(`live/${id}/audio`, { seq: 1, data: pcm(320) })).status).toBe(200);
    expect(google.sent).toEqual([pcm(3200), pcm(320)]);

    google.speak('user', 'xin chào');
    google.say({ type: 'audio', data: 'AAAA' });
    google.speak('model', `Key ${KEY}`);
    google.say({ type: 'interrupted' });
    google.say({ type: 'usage', usage: { textIn: 100, audioIn: 1_000, cachedText: 0, cachedAudio: 400, textOut: 10, audioOut: 2_000 } });
    google.say({ type: 'usage', usage: { textIn: 0, audioIn: 0, cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: 1_000 } });
    google.say({ type: 'idle' });
    expect([await events.next(), await events.next(), await events.next(), await events.next()]).toEqual([
      { type: 'heard', exchange: 0, text: 'xin chào' }, { type: 'audio', data: 'AAAA' }, { type: 'said', exchange: 0, text: 'Key [redacted]' }, { type: 'interrupted' },
    ]);
    // 100 x 0.75 + 600 x 3 + 400 x 0.15 + 10 x 4.5 + 2,000 x 12, then 1,000 x 12, for a million tokens each.
    for (const usd of [0.02598, 0.03798]) expect(await events.next()).toEqual({ type: 'cost', usd: expect.closeTo(usd, 8) });
    expect(await events.next()).toEqual({ type: 'turn' });

    expect((await post(`live/${id}/stop`)).status).toBe(200);
    expect(await events.next()).toEqual({ type: 'end', reason: 'stopped' });
    expect(await events.next()).toBeUndefined();
    expect(google.state.closed).toBe(1);
    expect(usage).toHaveLength(1);
    expect(usage[0]!.slice(0, 4)).toEqual(['ask', 'google', 'gemini-live-1', { inputTokens: 1_100, outputTokens: 3_010, totalTokens: 4_110, cacheReadTokens: 400 }]);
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
    leaving.google.say({ type: 'leaving' });
    expect(await leaving.events.next()).toEqual({ type: 'end', reason: 'limit' });
    const silent = await talk({ limits: { silentMs: 30 } });
    expect(await silent.events.next()).toEqual({ type: 'end', reason: 'silent' });
    for (const { google } of [limit, idle, leaving, silent]) expect(google.state.closed).toBe(1);
  });

  test('the page is told while the connection is taken up again, and the talk goes on', async () => {
    const { google, events } = await talk();
    google.say({ type: 'link', up: false });
    google.say({ type: 'link', up: true });
    expect([await events.next(), await events.next()]).toEqual([{ type: 'link', up: false }, { type: 'link', up: true }]);
    expect(google.state.closed).toBe(0);
  });

  test('a natural talk is in English, paid by the minute, and ends when nobody speaks although sound keeps coming', async () => {
    const google = fakeLive();
    const app = serve({ natural: true, connect: google.connect, limits: { costMs: 40, silentMs: 400 }, records: confirmed() });
    const events = eventReader(await app.post('live', { ...LIVE, style: 'natural' }));
    expect(await events.next()).toMatchObject({ type: 'ready' });
    expect(google.calls[0]).toMatchObject({ style: 'natural', language: 'en', instruction: plainInstruction('en', 'natural') });
    expect(google.calls[0]!.instruction).toEndWith('count down together).');
    const usage = { textIn: 1_000_000, audioIn: 0, cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: 0 };
    // The second report holds the first one.
    for (let time = 0; time < 2; time += 1) google.say({ type: 'usage', usage, whole: true });
    const sound = setInterval(() => google.say({ type: 'audio', data: pcm(64) }), 20);
    const costs: number[] = [];
    let last;
    for (let event = await events.next(); event; event = await events.next()) { last = event; if (event.type === 'cost') costs.push(event.usd); }
    clearInterval(sound);
    expect(last).toEqual({ type: 'end', reason: 'silent' });
    expect(costs.length).toBeGreaterThan(4);
    expect(costs[0]).toBeCloseTo(1.5, 2);
    expect(costs.at(-1)!).toBeGreaterThan(costs[0]!);
    expect(costs.at(-1)!).toBeLessThan(1.51);
    expect(app.usage[0]).toContain('gemini-live-duplex-1');
    expect((await app.post('live', { ...LIVE, style: 'other' })).status).toBe(400);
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
