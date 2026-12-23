import { z } from 'zod';
import type { AuditInput } from '../audit/store';
import { LumenError } from '../errors';
import { generationErrorCode, type TokenUsage } from '../generate/ai-logging';
import { askedKey } from '../generate/asked-key';
import type { Logger } from '../logs/logger';
import type { Fetch } from '../net/pinned-fetch';
import type { SecretStore } from '../secrets/store';
import type { UsageStore } from '../usage/service';
import { connectGeminiLive, type LiveConnector } from '../voice/gemini-live';
import { LIVE_LIMITS, type LiveLimits, LiveRelay } from '../voice/live';
import { transcribe } from '../voice/transcribe';
import {
  AUDIO_TYPES, type AudioType, LIVE_CHUNK_BYTES, LIVE_MODEL, SPOKEN_LANGUAGES, TRANSCRIBE_MAX_BYTES, TRANSCRIBE_MODEL,
  TRANSCRIPT_STYLES, VOICES,
} from '../voice/types';
import type { Route } from './router';

const encodedSize = (bytes: number) => Math.ceil(bytes / 3) * 4;
const MIMES = Object.values(AUDIO_TYPES) as [AudioType, ...AudioType[]];

const liveSchema = z.object({ voice: z.enum(VOICES), language: z.enum(['en', 'vi']) });
const transcribeSchema = z.object({
  audio: z.string().min(1).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  mime: z.enum(MIMES), style: z.enum(TRANSCRIPT_STYLES), language: z.enum(SPOKEN_LANGUAGES),
});

function valid<T>(schema: z.ZodType<T>, body: Record<string, unknown>) {
  // Checked first and on every request: no earlier answer stands in for this one.
  if (body.consent !== true) throw new LumenError('voice_consent_required', 409);
  const result = schema.safeParse(body);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

export interface VoiceServices {
  secrets: Pick<SecretStore, 'get'>;
  usage: Pick<UsageStore, 'record'>;
  audit?: (event: AuditInput) => void;
  logger?: Pick<Logger, 'log'>;
  fetch?: Fetch;
  /** Called with the provider when a request or a talk is about to start. */
  left?: (provider: string) => void;
  /** Replaced in tests. */
  connect?: LiveConnector;
  limits?: Partial<LiveLimits>;
}

/**
 * Voice over the local API, so it has the same token, host and origin checks as the rest.
 * These routes write their own audit events and must not be wrapped in `withAudit`, which
 * would add one event for each piece of microphone audio. Neither audio nor transcripts
 * are stored or logged.
 */
export function voiceRoutes({ secrets, usage, audit, logger, fetch, left, connect = connectGeminiLive, limits }: VoiceServices) {
  const relay = new LiveRelay(connect, { ...LIVE_LIMITS, ...limits });
  let transcribing = false;

  const key = (signal?: AbortSignal) => askedKey(secrets, 'google', signal);
  const report = (action: 'voice.live' | 'voice.transcribe', model: string, outcome: string, sent: boolean, tokens: TokenUsage, durationMs: number, errorCode?: string) => {
    try {
      if (sent) usage.record(action === 'voice.live' ? 'ask' : 'ingest', 'google', model, tokens, undefined, undefined, { durationMs, errorCode });
      audit?.({ actor: 'user', action, outcome });
      logger?.log(errorCode ? 'error' : 'info', 'ai', action, errorCode ? 'Voice request failed' : 'Voice request completed', { provider: 'google', model, latencyMs: durationMs, errorCode });
    } catch {
      // A talk can end from a timer or a socket event, where nothing could handle this.
    }
  };

  const routes: Route[] = [
    {
      method: 'POST', path: '/api/voice/transcribe', bodyLimit: encodedSize(TRANSCRIBE_MAX_BYTES) + 1_024,
      handle: async ({ body, signal }) => {
        const input = valid(transcribeSchema, body);
        if (transcribing) throw new LumenError('voice_busy', 409);
        transcribing = true;
        const started = Date.now();
        let sent = false;
        let tokens: TokenUsage = {};
        let errorCode: string | undefined;
        try {
          const apiKey = await key(signal);
          if (signal?.aborted) throw new LumenError('cancelled', 499);
          sent = true;
          left?.('google');
          const text = await transcribe({ apiKey, ...input }, (value) => { tokens = value; }, fetch, signal);
          return { text };
        } catch (error) {
          errorCode = generationErrorCode(error);
          throw error;
        } finally {
          transcribing = false;
          report('voice.transcribe', TRANSCRIBE_MODEL, errorCode ?? 'accepted', sent, tokens, Date.now() - started, errorCode);
        }
      },
    },
    {
      method: 'POST', path: '/api/voice/live',
      handle: async ({ body, signal }) => {
        const input = valid(liveSchema, body);
        const stream = await relay.start(async () => {
          const apiKey = await key(signal);
          if (!signal?.aborted) left?.('google');
          return { apiKey, ...input };
        }, (talk) => {
          const ordinary = ['stopped', 'limit', 'idle', 'closed'].includes(talk.outcome);
          report('voice.live', LIVE_MODEL, talk.outcome, talk.connected, talk.usage, talk.durationMs, ordinary ? undefined : talk.outcome);
        }, signal);
        return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
      },
    },
    {
      method: 'POST', path: '/api/voice/live/:id/audio', bodyLimit: encodedSize(LIVE_CHUNK_BYTES) + 256,
      handle: ({ params, body }) => { relay.get(params.id!).audio(body.seq, body.data); return { ok: true }; },
    },
    {
      method: 'POST', path: '/api/voice/live/:id/mute', optionalBody: true, bodyLimit: 256,
      handle: ({ params }) => { relay.get(params.id!).mute(); return { ok: true }; },
    },
    {
      method: 'POST', path: '/api/voice/live/:id/stop', optionalBody: true, bodyLimit: 256,
      handle: ({ params }) => { relay.get(params.id!).finish('stopped'); return { ok: true }; },
    },
  ];
  return { routes, close: () => relay.close() };
}
