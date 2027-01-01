import { LumenError } from '../errors';
import { refuseOffline } from '../net/offline';
import { type Fetch, pinnedFetch } from '../net/pinned-fetch';
import { failedAt, liveFailure } from './live-failure';
import { eventType, type LiveMessage, wireReader } from './live-wire';
import { DUPLEX_MODEL, LANGUAGE_CODES, LIVE_INPUT_RATE, LIVE_MODEL, type TalkStyle, type VoiceName } from './types';

/** One thing Gemini may ask Lumen to do, as a JSON schema. */
export interface LiveTool { name: string; description: string; parameters: Record<string, unknown> }

export interface LiveOptions {
  apiKey: string;
  voice: VoiceName;
  language: keyof typeof LANGUAGE_CODES;
  /** `turns` when left out. */
  style?: TalkStyle;
  /** Who Gemini is in this talk and what it must not do. */
  instruction: string;
  tools: readonly LiveTool[];
}

export interface LiveAnswer { result: object; failed: boolean }

export interface LiveUpstream {
  sendAudio(base64: string): void;
  /** The microphone was muted: Gemini answers what it has heard so far. */
  endAudio(): void;
  /**
   * The answer to one `call`. `answer` is asked at the moment it is sent, and again if it has to be sent again: while there
   * is no connection it waits, and in that time a record can be deleted or looking things up turned off.
   */
  sendResult(id: string, name: string, answer: () => LiveAnswer): void;
  close(): void;
}

export interface LiveCallbacks {
  onMessage(message: LiveMessage): void;
  /** `code` is set when the connection ended in a failure, and `reason` says where and with which code of Google's. */
  onClose(code?: string, reason?: string): void;
}

/** Resolves once Gemini has accepted the setup. Replaced in tests. */
export type LiveConnector = (options: LiveOptions, callbacks: LiveCallbacks) => Promise<LiveUpstream>;

const GOOGLE = 'https://generativelanguage.googleapis.com';
const VERSION = 'v1beta';
const CREATE_MS = 15_000;
/** The pauses before each try to take up a session whose connection was lost. */
const RETRY_MS = [0, 500, 1_500, 3_000] as const;
const STEADY_MS = 30_000;
/** A natural talk stands still without sound, so silence is sent whenever the page sends nothing. */
const QUIET_MS = 100;
/** The page can be this late in the middle of a sentence. Silence there would tear the words apart. Google allows 500 ms. */
const LATE_MS = 300;
const QUIET = Buffer.alloc(LIVE_INPUT_RATE * 2 * QUIET_MS / 1000).toString('base64');

/**
 * The session as it is created. Google keeps nothing of it (`store: false`), and refuses it whole for one field it does not
 * know. `behavior: 'BLOCKING'`, which one of its pages names for tools, is such a field here (tried on 23 December 2026).
 * Thinking is left at its lowest level, at which Gemini waits for the records by itself. The talk makes sure of it.
 */
export function liveSession({ voice, language, style = 'turns', instruction, tools }: Omit<LiveOptions, 'apiKey'>) {
  // This model looks things up while it goes on listening, and refuses the lowest thinking.
  // Google names one voice for it. Whether it takes the others is not written down.
  if (style === 'natural') return {
    model: DUPLEX_MODEL,
    store: false,
    system_instruction: instruction,
    ...(tools.length ? { tools: tools.map((tool) => ({ type: 'function', ...tool })) } : {}),
    generation_config: {
      thinking_level: 'low',
      speech_config: [{ voice: 'Fola', language: LANGUAGE_CODES.en }],
      audio_config: { input_stream: `audio/pcm;rate=${LIVE_INPUT_RATE}` },
    },
  };
  return {
    model: LIVE_MODEL,
    store: false,
    system_instruction: instruction,
    ...(tools.length ? { tools: tools.map((tool) => ({ type: 'function', ...tool })) } : {}),
    generation_config: {
      speech_config: [{ voice, language: LANGUAGE_CODES[language] }],
      audio_config: { input_stream: `audio/pcm;rate=${LIVE_INPUT_RATE}`, vad_mode: 'auto' },
    },
  };
}

/** The part of the SDK's connection Lumen uses. Its own types miss most live events, so each one is checked here. */
interface ClientEvent { event_type: string; [field: string]: unknown }
interface Connection {
  send(event: ClientEvent): Promise<void>;
  receive(): AsyncIterable<unknown>;
  cancel(): Promise<void>;
  /** Leaves this connection only. The session goes on at Google. */
  detach(): void;
}

const created = (status: number) => status === 401 || status === 403 ? 'provider_auth' : status === 429 ? 'provider_rate_limited'
  : status === 404 ? 'provider_model_not_found' : 'provider_error';

/** `address` is Google's own, except in tests, which give their pretend server's and shorter pauses. No setting or variable changes it. */
export function geminiLive({ fetch: fetcher, address = GOOGLE, pauses = RETRY_MS }: { fetch?: Fetch; address?: string; pauses?: readonly number[] } = {}): LiveConnector {
  const secure = address.startsWith('https:') ? pinnedFetch((host) => host === new URL(address).host, fetcher) : fetcher ?? fetch;
  return async ({ apiKey, ...options }, callbacks) => {
    // The SDK opens its connection with a library of its own.
    refuseOffline();
    // The SDK is large and most runs of Lumen never talk, so it is loaded now, while Google makes the session.
    const sdk = import('@google/genai/node');
    sdk.catch(() => {});
    // The SDK's own call could drop fields it does not know yet.
    const response = await secure(`${address}/${VERSION}/interactions`, {
      method: 'POST', headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify(liveSession(options)), signal: AbortSignal.timeout(CREATE_MS),
    }).catch((error: unknown) => {
      const late = error instanceof Error && error.name === 'TimeoutError';
      throw new LumenError(late ? 'provider_timeout' : 'provider_error', late ? 504 : 502, failedAt('session'));
    });
    if (!response.ok) {
      const { status } = response;
      // 400 and 422: what Lumen asked for is not accepted, and asking again changes nothing. Only the status is known,
      // because what Google writes with it can repeat the key and is dropped before it gets here.
      throw new LumenError(status === 400 || status === 422 ? 'voice_refused' : created(status), 502, failedAt('session', status));
    }
    const { id } = await response.json().catch(() => ({})) as { id?: unknown };
    if (typeof id !== 'string' || !id) throw new LumenError('voice_protocol', 502);

    const { GoogleGenAI } = await sdk;
    // Every value the SDK would otherwise read from the environment is fixed here, so no variable can send the key to
    // another host or API. The key goes in a header, never in the address.
    const client = new GoogleGenAI({ apiKey, enterprise: false, httpOptions: { baseUrl: `${address}/`, apiVersion: VERSION } });
    const open = async (): Promise<Connection> => {
      // Also each time the talk is taken up again.
      refuseOffline();
      try {
        return await client.interactions.connect(id, { transport: 'websocket', api_version: VERSION });
      } catch (error) {
        // The SDK's text names no reason. The status stands beside it.
        const status = (error as { httpStatus?: unknown } | null)?.httpStatus;
        throw new LumenError(typeof status === 'number' ? created(status) : liveFailure(error instanceof Error ? error.message : ''), 502,
          failedAt('connection', status, (error as { closeCode?: unknown } | null)?.closeCode));
      }
    };
    const read = wireReader();
    /** Undefined while the connection is being taken up again. */
    let connection: Connection | undefined;
    let closed = false;
    /** Answers to lookups that came while there was no connection. Gemini waits for each of them. */
    const waiting: (() => ClientEvent)[] = [];
    let quiet: ReturnType<typeof setInterval> | undefined;
    let heardAt = 0;
    /** Ends the session at Google at once. Only leaving it would keep it, with what it was told, in memory there for up to an hour. */
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(quiet);
      // Without a connection right now, the next one is made only to say this.
      void connection?.cancel().catch(() => {});
    };
    const end = (code?: string, reason?: string) => {
      if (closed) return;
      close();
      callbacks.onClose(code, reason);
    };
    const send = (event: ClientEvent) => { connection?.send(event).catch(() => {}); };
    const answer = (event: () => ClientEvent) => {
      if (!connection) return void waiting.push(event);
      const made = event();
      // Asking for it can end the talk. Then Google gets nothing more.
      if (!closed) connection.send(made).catch(() => { waiting.push(event); });
    };

    /** Reads one connection to its end. True: the session goes on, so it can be taken up again. */
    const listen = async (from: Connection, connected: () => void): Promise<boolean> => {
      try {
        for await (const event of from.receive()) {
          if (eventType(event) === 'interaction.connected') connected();
          for (const message of read(event)) {
            if (closed) return false;
            if (message.type === 'leaving') { from.detach(); return true; }
            if (message.type === 'failed') throw new LumenError(message.code, 502, message.reason);
            callbacks.onMessage(message);
          }
        }
        // Without an error the session itself is over.
        return false;
      } catch (error) {
        if (error instanceof LumenError) throw error;
        // The line was lost. The SDK's own errors name a close code and nothing else worth keeping.
        return true;
      }
    };
    /** Connects and waits until Google has taken the session up. Goes on reading after that, and says how it ended. */
    const attach = async () => {
      const next = await open();
      let connected = () => {};
      const accepted = new Promise<void>((resolve) => { connected = resolve; });
      const over = listen(next, connected);
      over.catch(() => {});
      const waited = Promise.withResolvers<never>();
      const timer = setTimeout(() => waited.reject(new LumenError('provider_timeout', 504, failedAt('connection'))), CREATE_MS);
      try {
        await Promise.race([accepted, waited.promise, over.then(() => { throw new LumenError('provider_error', 502, failedAt('connection', 'ended')); })]);
      } catch (error) {
        void next.cancel().catch(() => {});
        throw error;
      } finally {
        clearTimeout(timer);
      }
      return { next, over };
    };
    const again = async () => {
      let last: unknown;
      for (const pause of pauses) {
        await new Promise((resolve) => setTimeout(resolve, pause));
        try {
          return await attach();
        } catch (error) {
          last = error;
          // Trying again cannot change these.
          if (error instanceof LumenError && ['provider_auth', 'provider_model_not_found', 'voice_protocol'].includes(error.code)) break;
        }
      }
      throw last;
    };

    let { next, over } = await attach();
    connection = next;
    const natural = options.style === 'natural';
    if (natural) quiet = setInterval(() => { if (Date.now() - heardAt >= LATE_MS) send({ event_type: 'input.audio.append', data: QUIET }); }, QUIET_MS);
    void (async () => {
      let lost = 0;
      try {
        for (;;) {
          const since = Date.now();
          if (!await over) return end();
          connection = undefined;
          // A line that breaks again and again is given up. One that held for a while starts from zero.
          lost = Date.now() - since > STEADY_MS ? 1 : lost + 1;
          if (lost > pauses.length) return end('provider_error', failedAt('connection', 'lost'));
          if (!closed) callbacks.onMessage({ type: 'link', up: false });
          ({ next, over } = await again());
          connection = next;
          if (closed) return void next.cancel().catch(() => {});
          for (const event of waiting.splice(0)) answer(event);
          callbacks.onMessage({ type: 'link', up: true });
        }
      } catch (error) {
        if (error instanceof LumenError) end(error.code, error.detail);
        else end('provider_error');
      }
    })();
    return {
      sendAudio: (data) => { heardAt = Date.now(); send({ event_type: 'input.audio.append', data }); },
      // Google says never to stop the sound of a natural talk. The silence that follows says the same.
      endAudio: () => { if (!natural) send({ event_type: 'input.audio.stop' }); },
      sendResult: (call, name, asked) => answer(() => { const { result, failed } = asked(); return { event_type: 'function_result', call_id: call, name, is_error: failed, result }; }),
      close,
    };
  };
}
