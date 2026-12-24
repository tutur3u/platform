import type { AuditInput } from '../../src/audit/store';
import { startServer, TOKEN_HEADER } from '../../src/server/server';
import { newSessionToken } from '../../src/server/token';
import { voiceRoutes, type VoiceServices } from '../../src/server/voice-routes';
import { type LiveAnswer, type LiveCallbacks, type LiveConnector, liveSession, type LiveOptions } from '../../src/voice/gemini-live';
import type { LiveMessage } from '../../src/voice/live-wire';
import type { LiveEvent } from '../../src/voice/types';

/** The voice routes behind a real local server, with no key, network or cost of its own. */
export function serveVoice(cleanups: (() => void)[], key: string | null, services: Partial<VoiceServices> = {}) {
  const audit: AuditInput[] = [];
  const usage: unknown[][] = [];
  let reads = 0;
  const voice = voiceRoutes({
    secrets: { allowed: true, get: async () => { reads += 1; return key; } },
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

/** What Google takes when a session is made, by what the real one accepted and refused on 23 December 2026. */
const FIELDS: Record<string, readonly string[]> = {
  '': ['model', 'store', 'system_instruction', 'tools', 'generation_config'],
  tools: ['type', 'name', 'description', 'parameters'],
  generation_config: ['thinking_level', 'speech_config', 'audio_config'],
  speech_config: ['voice', 'language'],
  audio_config: ['input_stream', 'vad_mode'],
};
/** Google refuses the whole session for one field it does not know, and names it in words like these. */
export function refusal(session: object, at = '', where = at): { error: { code: string; message: string } } | undefined {
  for (const [key, value] of Object.entries(session)) {
    if (!FIELDS[at]!.includes(key)) return { error: { code: 'invalid_request', message: `Unknown parameter '${key}'${where ? ` at '${where}'` : ''}.` } };
    if (!FIELDS[key]) continue;
    for (const [index, item] of [value].flat().entries()) {
      const refused = refusal(item as object, key, Array.isArray(value) ? `${key}[${index}]` : key);
      if (refused) return refused;
    }
  }
  return undefined;
}

/** Stands in for Google's side of one Gemini Live connection. */
export function fakeLive(options: { hold?: boolean; reject?: Error } = {}) {
  const calls: LiveOptions[] = [];
  const sent: string[] = [];
  /** The answers to lookups, in the order they were sent. */
  const results: { id: string; name: string; result: Record<string, unknown>; failed: boolean }[] = [];
  let callbacks: LiveCallbacks | undefined;
  /** Answers that came while the connection was away, not asked for yet. */
  let waiting: (() => void)[] | undefined;
  let pieces = 0;
  let accept = () => {};
  const held = new Promise<void>((resolve) => { accept = resolve; });
  const state = { closed: 0, muted: 0 };
  const connect: LiveConnector = async (given, handlers) => {
    calls.push(given);
    callbacks = handlers;
    if (options.hold) await held;
    if (options.reject) throw options.reject;
    const refused = refusal(liveSession(given));
    if (refused) throw new Error(refused.error.message);
    return {
      sendAudio: (data) => { sent.push(data); },
      endAudio: () => { state.muted += 1; },
      sendResult: (id, name, answer: () => LiveAnswer) => {
        // As with the real one, nothing goes out any more once asking for it has ended the talk.
        const send = () => { const { result, failed } = answer(); if (!state.closed) results.push({ id, name, result: result as Record<string, unknown>, failed }); };
        if (waiting) waiting.push(send);
        else send();
      },
      close: () => { state.closed += 1; },
    };
  };
  const say = (message: LiveMessage) => callbacks!.onMessage(message);
  /** One whole piece of speech, as Google sends it. */
  const speak = (role: 'user' | 'model', text: string) => {
    const id = `piece-${pieces += 1}`;
    say({ type: 'speech', id, role, text: '', state: 'start' });
    say({ type: 'speech', id, role, text, state: 'more' });
    say({ type: 'speech', id, role, text: '', state: 'stop' });
  };
  return {
    connect, calls, sent, results, state, accept, say, speak,
    /** The connection is lost, and comes back. */
    lose: () => { waiting = []; say({ type: 'link', up: false }); },
    waits: () => waiting?.length ?? 0,
    back: () => { const all = waiting ?? []; waiting = undefined; for (const send of all) send(); say({ type: 'link', up: true }); },
    drop: (code?: string, reason?: string) => callbacks!.onClose(code, reason),
  };
}

/** Reads the events of a live response one at a time. */
export function eventReader(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next(): Promise<LiveEvent | undefined> {
      for (;;) {
        const end = buffer.indexOf('\n');
        if (end >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          return JSON.parse(line) as LiveEvent;
        }
        const { value, done } = await reader.read();
        if (done) return undefined;
        buffer += decoder.decode(value, { stream: true });
      }
    },
    cancel: () => reader.cancel(),
  };
}

export const pcm = (bytes: number) => Buffer.alloc(bytes, 1).toString('base64');
