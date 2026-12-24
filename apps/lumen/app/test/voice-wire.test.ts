// The connection to Gemini Live, against a pretend server on this computer. Its events are made from Google's published pages.
import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { ServerWebSocket } from 'bun';
import { failedAt, liveFailure } from '../src/voice/live-failure';
import { geminiLive, type LiveOptions, liveSession } from '../src/voice/gemini-live';
import { type LiveMessage, wireReader } from '../src/voice/live-wire';
import { refusal } from './fixtures/voice-live';
import { canaryKey } from './helpers';

const KEY = canaryKey();
const TOOL = { name: 'search_records', description: 'Searches.', parameters: { type: 'object', properties: {} } };
const OPTIONS: LiveOptions = { apiKey: KEY, voice: 'Puck', language: 'en', instruction: 'Be brief.', tools: [TOOL] };
const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
const until = async (ready: () => boolean) => { for (let wait = 0; wait < 300 && !ready(); wait += 1) await Bun.sleep(10); expect(ready()).toBe(true); };

describe('what Google sends', () => {
  const read = wireReader();
  const cases: [string, Record<string, unknown>, LiveMessage[]][] = [
    ['sound', { event_type: 'output.audio.append', data: 'AAAAAAAAAAAA' }, [{ type: 'audio', data: 'AAAAAAAAAAAA' }]],
    ['an empty first piece', { event_type: 'output.audio.append', data: '' }, []],
    ['speech that begins', { event_type: 'output.transcript.start', transcript_id: 't1', source: 'user' }, [{ type: 'speech', id: 't1', role: 'user', text: '', state: 'start' }]],
    ['a guess', { event_type: 'output.transcript.delta', transcript_id: 't1', transcription_type: 'interim', text: 'Lan' }, []],
    ['its text, whose speaker only the start named', { event_type: 'output.transcript.delta', transcript_id: 't1', transcription_type: 'final', text: 'Lantern' }, [{ type: 'speech', id: 't1', role: 'user', text: 'Lantern', state: 'more' }]],
    ['its end', { event_type: 'output.transcript.stop', transcript_id: 't1' }, [{ type: 'speech', id: 't1', role: 'user', text: '', state: 'stop' }]],
    ['an interruption', { event_type: 'output.interrupted' }, [{ type: 'interrupted' }]],
    ['a finished reply', { event_type: 'interaction.status_update', status: 'idle' }, [{ type: 'idle' }]],
    ['a reply under way', { event_type: 'interaction.status_update', status: 'in_progress' }, []],
    ['a lookup', { event_type: 'function_call', call_id: 'c1', name: 'search_records', arguments: { query: 'kiln' } }, [{ type: 'call', id: 'c1', name: 'search_records', input: { query: 'kiln' } }]],
    ['a lookup without words', { event_type: 'function_call', call_id: 'c2', name: 'whats_due', arguments: null }, [{ type: 'call', id: 'c2', name: 'whats_due', input: {} }]],
    ['use by kind', { event_type: 'usage_update', usage: { total_input_tokens: 30, total_output_tokens: 9, total_thought_tokens: 2,
      input_tokens_by_modality: [{ modality: 'TEXT', tokens: 10 }, { modality: 'AUDIO', tokens: 20 }], output_tokens_by_modality: [{ modality: 'audio', tokens: 9 }], cached_tokens_by_modality: [{ modality: 'text', tokens: 4 }] } },
      [{ type: 'usage', usage: { textIn: 10, audioIn: 20, cachedText: 4, cachedAudio: 0, textOut: 2, audioOut: 9 } }]],
    ['use without kinds, counted at the higher price', { event_type: 'usage_update', usage: { total_input_tokens: 30, total_output_tokens: 9, total_cached_tokens: 5 } },
      [{ type: 'usage', usage: { textIn: 0, audioIn: 30, cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: 9 } }]],
    ['a notice to reconnect', { event_type: 'interaction.requires_reconnection' }, [{ type: 'leaving' }]],
    ['the end', { event_type: 'interaction.completed' }, [{ type: 'ended' }]],
    ['use of a talk that is paid by the minute, always all of it', { event_type: 'interaction.status_update', status: 'idle', usage: { total_input_tokens: 30, input_tokens_by_modality: [{ modality: 'text', tokens: 30 }], total_output_tokens: 0 } },
      [{ type: 'usage', whole: true, usage: { textIn: 30, audioIn: 0, cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: 0 } }, { type: 'idle' }]],
    // As the real one sent it on 23 December 2026, with the thinking beside what was said.
    ['use of a talk in turns, which is all of it too', { event_type: 'interaction.status_update', interaction_id: 'v1_x', status: 'in_progress', usage: { total_tokens: 730, total_input_tokens: 493,
      input_tokens_by_modality: [{ modality: 'text', tokens: 375 }, { modality: 'audio', tokens: 118 }], total_output_tokens: 87, output_tokens_by_modality: [{ modality: 'text', tokens: 15 }, { modality: 'audio', tokens: 72 }], total_thought_tokens: 150 } },
      [{ type: 'usage', whole: true, usage: { textIn: 375, audioIn: 118, cachedText: 0, cachedAudio: 0, textOut: 165, audioOut: 72 } }]],
    ['Google waiting for an answer', { event_type: 'interaction.status_update', status: 'requires_action' }, []],
    ['sound with the name of its piece', { event_type: 'output.audio.append', data: 'AAAAAAAAAAAA', stream_id: 'out_0' }, [{ type: 'audio', data: 'AAAAAAAAAAAA', stream: 'out_0' }]],
    ['a talk Google calls failed', { event_type: 'interaction.status_update', status: 'failed' }, [{ type: 'failed', code: 'provider_error', reason: 'talk failed' }]],
    ['steps', { event_type: 'step.delta', anything: 1 }, []],
    ['an error, without its words', { event_type: 'error', error: { code: 'x', message: `quota of ${KEY}` } }, [{ type: 'failed', code: 'provider_rate_limited', reason: 'talk x' }]],
  ];
  for (const [what, event, messages] of cases) test(what, () => { expect(read(event)).toEqual(messages); });

  test('anything unknown or incomplete is refused and never guessed at', () => {
    for (const event of [null, 'text', [], {}, { event_type: 'output.video.append', data: 'AAAA' }, { event_type: 'output.audio.append' }, { event_type: 'output.audio.append', data: '<b>' },
      { event_type: 'function_call', name: 'search_records' }, { event_type: 'function_call', call_id: 'c', name: 'x', arguments: 'query' }, { event_type: 'output.transcript.delta', text: 'x' },
      { event_type: 'output.transcript.start', transcript_id: 't', source: 'system' }, { event_type: 'usage_update', usage: { total_input_tokens: -1 } }]) {
      expect(() => wireReader()(event)).toThrow('voice_protocol');
    }
  });

  test('the log gets Google\'s code and never its words or a key', () => {
    expect(failedAt('session', 400, 'invalid_request', 'INVALID_ARGUMENT')).toBe('session 400 invalid_request INVALID_ARGUMENT');
    expect(failedAt('connection', undefined, 1006, null)).toBe('connection 1006');
    for (const words of [KEY, `quota of ${KEY}`, 'AIzaSyA1', { a: 1 }, '<b>', 'a'.repeat(41), 123456]) expect(failedAt('talk', words)).toBe('talk');
  });

  test('reasons become codes', () => {
    expect(liveFailure('API key not valid. Please pass a valid API key.')).toBe('provider_auth');
    expect(liveFailure('You exceeded your current quota')).toBe('provider_rate_limited');
    expect(liveFailure('models/x is not found for API version v1beta')).toBe('provider_model_not_found');
    expect(liveFailure(`failed: wss://host/?key=${KEY}`)).toBe('provider_error');
  });
});

test('nothing is stored at Google, and it is asked for nothing it does not know', () => {
  const session = liveSession(OPTIONS);
  expect(session).toEqual({
    model: 'gemini-live-1', store: false, system_instruction: 'Be brief.', tools: [{ type: 'function', ...TOOL }],
    generation_config: { speech_config: [{ voice: 'Puck', language: 'en-US' }], audio_config: { input_stream: 'audio/pcm;rate=16000', vad_mode: 'auto' } },
  });
  expect(liveSession({ ...OPTIONS, tools: [] })).not.toHaveProperty('tools');
  expect(JSON.stringify(session)).not.toContain(KEY);
  for (const style of ['turns', 'natural'] as const) expect(refusal(liveSession({ ...OPTIONS, style }))).toBeUndefined();
  // What the real one answered to the first try.
  expect(refusal({ ...session, tools: [{ type: 'function', ...TOOL, behavior: 'BLOCKING' }] })?.error.message).toBe("Unknown parameter 'behavior' at 'tools[0]'.");
  expect(refusal({ ...session, generation_config: { tool_behavior: 1 } })).toBeDefined();
});

test('a natural talk asks for what its model can do', () => {
  expect(liveSession({ ...OPTIONS, style: 'natural', language: 'vi' })).toEqual({
    model: 'gemini-live-duplex-1', store: false, system_instruction: 'Be brief.', tools: [{ type: 'function', ...TOOL }],
    generation_config: { thinking_level: 'low', speech_config: [{ voice: 'Fola', language: 'en-US' }], audio_config: { input_stream: 'audio/pcm;rate=16000' } },
  });
});

/** Long enough to do something while there is no connection. */
const GAP = [300, 10, 20];

/** Google's side: one request that makes the session, then a socket. */
function google({ status = 200, answer = { id: 'session-1' }, connected = true, pauses = [0, 10, 20] }: { status?: number; answer?: unknown; connected?: boolean; pauses?: number[] } = {}) {
  const seen: { address: string; key: string | null; body?: unknown }[] = [];
  const got: Record<string, unknown>[] = [];
  const state = { closed: 0, opened: 0, refuse: 0 };
  let socket: ServerWebSocket<unknown> | undefined;
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request, self) {
      const key = request.headers.get('x-goog-api-key');
      if (request.headers.get('upgrade')) {
        seen.push({ address: request.url, key });
        if (state.refuse) return new Response(null, { status: state.refuse });
        return self.upgrade(request) ? undefined : new Response(null, { status: 400 });
      }
      const body = await request.json() as object;
      seen.push({ address: request.url, key, body });
      const refused = refusal(body);
      return refused ? Response.json(refused, { status: 400 }) : Response.json(answer, { status });
    },
    websocket: {
      message(from, data) {
        const event = JSON.parse(String(data)) as Record<string, unknown>;
        got.push(event);
        if (event.event_type === 'interaction.connect' && connected) from.send(JSON.stringify({ event_type: 'interaction.connected' }));
      },
      open(from) { socket = from; state.opened += 1; },
      close() { state.closed += 1; },
    },
  });
  cleanups.push(() => { void server.stop(true); });
  const messages: LiveMessage[] = [];
  const closes: (string | undefined)[] = [];
  const reasons: (string | undefined)[] = [];
  const connect = (more: Partial<LiveOptions> = {}) => geminiLive({ address: `http://127.0.0.1:${server.port}`, pauses })({ ...OPTIONS, ...more }, { onMessage: (message) => { messages.push(message); }, onClose: (code, reason) => { closes.push(code); reasons.push(reason); } });
  return { seen, got, state, messages, closes, reasons, connect, send: (event: unknown) => socket!.send(typeof event === 'string' ? event : JSON.stringify(event)), drop: (code: number) => socket!.close(code) };
}

describe('the connection', () => {
  // Reading the large SDK from the disk for the first time can take longer than a test may.
  beforeAll(async () => { await import('@google/genai/node'); }, 60_000);
  test('the key travels in a header only, both directions work, and the end is told to Google at once', async () => {
    const { seen, got, state, messages, closes, connect, send } = google();
    const upstream = await connect();
    expect(seen.map(({ key }) => key)).toEqual([KEY, KEY]);
    for (const { address } of seen) expect(address).not.toContain(KEY);
    expect(seen[0]!.address).toEndWith('/v1beta/interactions');
    expect(seen[0]!.body).toEqual(liveSession(OPTIONS));
    expect(got).toEqual([{ event_type: 'interaction.connect', id: 'session-1' }]);
    upstream.sendAudio('AAAA');
    upstream.endAudio();
    upstream.sendResult('c1', 'search_records', () => ({ result: { found: 0 }, failed: false }));
    await until(() => got.length === 4);
    expect(got.slice(1)).toEqual([{ event_type: 'input.audio.append', data: 'AAAA' }, { event_type: 'input.audio.stop' },
      { event_type: 'function_result', call_id: 'c1', name: 'search_records', is_error: false, result: { found: 0 } }]);
    send({ event_type: 'output.interrupted' });
    await until(() => messages.length === 1);
    upstream.close();
    upstream.close();
    await until(() => state.closed === 1);
    expect(got.slice(4)).toEqual([{ event_type: 'interaction.cancel' }]);
    // Lumen ended it itself, so there is nothing to report.
    expect(closes).toEqual([]);
  });

  test('something unknown or an error ends the talk with a code', async () => {
    for (const [act, code] of [
      [({ send }) => send({ event_type: 'output.video.append' }), 'voice_protocol'], [({ send }) => send({ event_type: 'error', error: { code: 429 } }), 'provider_rate_limited'],
    ] as [(side: ReturnType<typeof google>) => void, string][]) {
      const side = google();
      await side.connect();
      act(side);
      await until(() => side.closes.length === 1);
      expect(side.closes).toEqual([code]);
      expect(side.messages).toEqual([]);
      await until(() => side.state.closed === 1);
    }
  });

  test('a refused session never opens a socket, and Google\'s words are dropped', async () => {
    for (const [status, code] of [[400, 'voice_refused'], [401, 'provider_auth'], [403, 'provider_auth'], [404, 'provider_model_not_found'], [429, 'provider_rate_limited'], [500, 'provider_error']] as const) {
      const side = google({ status, answer: { error: { code: 'some_code', message: `refused ${KEY}` } } });
      expect(await side.connect().then(() => '', (error: Error) => String(error))).toBe(`LumenError: ${code}: session ${status}`);
      expect(side.seen).toHaveLength(1);
    }
    expect(await google({ answer: { name: 'no id' } }).connect().then(() => '', (error: Error) => error.message)).toBe('voice_protocol');
  });

  test('a session that Google does not answer in time, or that cannot be reached, says which', async () => {
    for (const [name, text] of [['TimeoutError', 'provider_timeout: session'], ['TypeError', 'provider_error: session']] as const) {
      // Through the same protection as in the app, which passes on only the name of what went wrong.
      const connect = geminiLive({ fetch: async () => { throw new DOMException(`near ${KEY}`, name); } });
      expect(await connect(OPTIONS, { onMessage: () => {}, onClose: () => {} }).then(() => '', (error: Error) => error.message)).toBe(text);
    }
  });

  test('a connection that is lost, or that Google announces to close, is taken up again in the same session', async () => {
    for (const lose of [({ drop }) => drop(1011), ({ send }) => send({ event_type: 'interaction.requires_reconnection' })] as ((side: ReturnType<typeof google>) => void)[]) {
      const side = google({ pauses: GAP });
      const upstream = await side.connect();
      lose(side);
      await until(() => side.messages.length === 1);
      // The answer to a lookup waits for the new connection. Sound of the moment in between is not sent later.
      upstream.sendAudio('AAAA');
      let asked = 0;
      let found = 3;
      upstream.sendResult('c1', 'search_records', () => { asked += 1; return { result: { found }, failed: false }; });
      // It is asked for once it can leave, so what changes until then counts.
      expect(asked).toBe(0);
      found = 0;
      await until(() => side.messages.length === 2 && side.got.some(({ event_type }) => event_type === 'function_result'));
      expect(side.messages).toEqual([{ type: 'link', up: false }, { type: 'link', up: true }]);
      expect(side.got.filter(({ event_type }) => event_type === 'interaction.connect')).toEqual([{ event_type: 'interaction.connect', id: 'session-1' }, { event_type: 'interaction.connect', id: 'session-1' }]);
      expect(side.got.filter(({ event_type }) => event_type === 'function_result')).toMatchObject([{ call_id: 'c1', is_error: false, result: { found: 0 } }]);
      expect(asked).toBe(1);
      expect(side.got.filter(({ event_type }) => event_type === 'input.audio.append')).toHaveLength(0);
      // One session was made, and the key stood in no address.
      expect(side.seen.filter(({ body }) => body)).toHaveLength(1);
      for (const { address } of side.seen) expect(address).not.toContain(KEY);
      side.send({ event_type: 'output.interrupted' });
      await until(() => side.messages.length === 3);
      upstream.close();
      await until(() => side.got.at(-1)?.event_type === 'interaction.cancel');
      expect(side.closes).toEqual([]);
    }
  });

  test('an answer that ends the talk while it is asked for is not sent, and neither are those behind it', async () => {
    for (const away of [false, true]) {
      const side = google({ pauses: GAP });
      const upstream = await side.connect();
      if (away) {
        side.drop(1011);
        await until(() => side.messages.length === 1);
      }
      for (const id of ['c1', 'c2']) upstream.sendResult(id, 'search_records', () => { upstream.close(); return { result: { found: 3 }, failed: false }; });
      await until(() => side.got.at(-1)?.event_type === 'interaction.cancel');
      await Bun.sleep(30);
      expect(side.got.some(({ event_type }) => event_type === 'function_result')).toBe(false);
    }
  });

  test('a natural talk is never without sound: silence goes out while the page sends nothing, until it ends', async () => {
    const side = google();
    const upstream = await side.connect({ style: 'natural' });
    const sounds = () => side.got.filter(({ event_type }) => event_type === 'input.audio.append').map(({ data }) => String(data));
    // A page that is a little late does not get silence in the middle of a word.
    for (let time = 0; time < 4; time += 1) { upstream.sendAudio('AQAB'); await Bun.sleep(120); }
    expect(sounds().filter((data) => data !== 'AQAB')).toEqual([]);
    side.got.splice(0);
    upstream.sendAudio('AQAB');
    upstream.endAudio();
    await until(() => sounds().length >= 3);
    expect(sounds()[0]).toBe('AQAB');
    expect(Buffer.from(sounds()[1]!, 'base64').equals(Buffer.alloc(3_200))).toBe(true);
    expect(side.got.some(({ event_type }) => event_type === 'input.audio.stop')).toBe(false);
    // Also after the connection was made again.
    side.drop(1011);
    await until(() => side.messages.some((message) => message.type === 'link' && message.up));
    const before = sounds().length;
    await until(() => sounds().length > before);
    upstream.close();
    await until(() => side.got.at(-1)?.event_type === 'interaction.cancel');
    const after = sounds().length;
    await Bun.sleep(250);
    expect(sounds()).toHaveLength(after);
  });

  test('it is given up after a few tries', async () => {
    const side = google();
    await side.connect();
    side.state.refuse = 503;
    side.drop(1011);
    await until(() => side.closes.length === 1);
    expect(side.closes).toEqual(['provider_error']);
    expect(side.reasons).toEqual(['connection 503']);
    expect(side.seen).toHaveLength(5);
  });

  test('a refused key is not tried again', async () => {
    for (const status of [401, 403]) {
      const side = google();
      await side.connect();
      side.state.refuse = status;
      side.drop(1011);
      await until(() => side.closes.length === 1);
      expect(side.closes).toEqual(['provider_auth']);
      expect(side.reasons).toEqual([`connection ${status}`]);
      expect(side.seen).toHaveLength(3);
    }
  });

  test('a talk that ends while there is no connection is still ended at Google', async () => {
    const side = google({ pauses: GAP });
    const upstream = await side.connect();
    side.drop(1011);
    await until(() => side.messages.length === 1);
    let asked = 0;
    upstream.sendResult('c1', 'search_records', () => { asked += 1; return { result: {}, failed: false }; });
    upstream.close();
    await until(() => side.got.at(-1)?.event_type === 'interaction.cancel');
    expect(asked).toBe(0);
    expect(side.got.some(({ event_type }) => event_type === 'function_result')).toBe(false);
    expect(side.state.opened).toBe(2);
    expect(side.closes).toEqual([]);
    expect(side.messages).toEqual([{ type: 'link', up: false }]);
  });
});
