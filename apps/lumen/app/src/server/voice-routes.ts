import { z } from 'zod';
import type { AuditInput } from '../audit/store';
import { LumenError } from '../errors';
import { generationErrorCode, type TokenUsage } from '../generate/ai-logging';
import { observedSchema } from './chat-routes';
import { askedKey } from '../generate/asked-key';
import type { Logger } from '../logs/logger';
import type { Fetch } from '../net/pinned-fetch';
import { redactStoredText } from '../secrets/redact';
import type { SecretStore } from '../secrets/store';
import type { UsageStore } from '../usage/service';
import { pageSchema } from '../chat-page/schema';
import { plainInstruction } from '../live-talk/prompt';
import { RecordTalk, type RecordTalkServices } from '../live-talk/record-talk';
import { agreeNearby, nearbyAgreed, recordsState, setRecords } from '../live-talk/switch';
import { geminiLive, type LiveConnector } from '../voice/gemini-live';
import { LIVE_LIMITS, type LiveLimits, LiveRelay } from '../voice/live';
import { speechModel } from '../voice/local-catalog';
import { type LocalSpeech, wavSamples } from '../voice/local-speech';
import { transcribe } from '../voice/transcribe';
import {
  AUDIO_TYPES, type AudioType, LIVE_CHUNK_BYTES, SPOKEN_LANGUAGES, TRANSCRIBE_MAX_BYTES, TRANSCRIBE_MODEL,
  TALK_STYLES, talkModel, TRANSCRIPT_STYLES, VOICES,
} from '../voice/types';
import type { Route } from './router';

const encodedSize = (bytes: number) => Math.ceil(bytes / 3) * 4;
const MIMES = Object.values(AUDIO_TYPES) as [AudioType, ...AudioType[]];

const liveSchema = z.object({
  voice: z.enum(VOICES), language: z.enum(['en', 'vi']),
  style: z.enum(TALK_STYLES).default('turns'),
  /** The chat whose records Gemini may look into, as the page shows it. Without it the talk has no access to any. */
  chat: z.strictObject({ id: z.string().min(1).max(100), observed: observedSchema, page: pageSchema.optional() }).optional(),
});
const recordsSchema = z.strictObject({ on: z.boolean(), paid: z.literal(true).optional() });
const nearbySchema = z.strictObject({ nearby: z.literal(true) });
const transcribeSchema = z.object({
  audio: z.string().min(1).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  mime: z.enum(MIMES), style: z.enum(TRANSCRIPT_STYLES), language: z.enum(SPOKEN_LANGUAGES),
});

const localSchema = z.object({
  model: z.string().max(100), audio: transcribeSchema.shape.audio, style: z.enum(TRANSCRIPT_STYLES), language: z.enum(SPOKEN_LANGUAGES),
});

function valid<T>(schema: z.ZodType<T>, body: Record<string, unknown>) {
  // Checked first and on every request: no earlier answer stands in for this one.
  if (body.consent !== true) throw new LumenError('voice_consent_required', 409);
  return parsed(schema, body);
}

function parsed<T>(schema: z.ZodType<T>, body: Record<string, unknown>) {
  const result = schema.safeParse(body);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

export interface VoiceServices {
  /** Offers the natural conversation. Off until a real one was good: then the page shows nothing of it and none can begin. */
  natural?: boolean;
  /** What a talk with records reads and where it is saved. Without it no talk can look anything up. */
  records?: RecordTalkServices;
  /** `allowed` is false once nothing of the project may leave this Mac. */
  secrets: Pick<SecretStore, 'get' | 'allowed'>;
  usage: Pick<UsageStore, 'record'>;
  audit?: (event: AuditInput) => void;
  logger?: Pick<Logger, 'log'>;
  /** Speech to text on this computer. */
  speech?: LocalSpeech;
  fetch?: Fetch;
  /** Called with the provider when a request or a talk is about to start. */
  left?: (provider: string) => void;
  /** Replaced in tests. */
  connect?: LiveConnector;
  limits?: Partial<LiveLimits>;
  /** Opens the page of System Settings where the microphone is taken away. Replaced in tests. */
  openSettings?: () => Promise<number>;
}

/** A fixed address, so nothing from a request reaches the command. */
const MICROPHONE_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
const openMicrophoneSettings = async () => process.platform === 'darwin'
  ? await Bun.spawn(['/usr/bin/open', MICROPHONE_SETTINGS], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).exited : 1;

/**
 * Voice over the local API, so it has the same token, host and origin checks as the rest.
 * These routes write their own audit events and must not be wrapped in `withAudit`, which
 * would add one event for each piece of microphone audio. Audio is never stored, and nothing
 * of a talk is logged. What was said is saved in the chat only when the talk may look into records.
 */
export function voiceRoutes({ natural = false, records, secrets, usage, audit, logger, speech, fetch, left, connect = geminiLive({ fetch }), limits, openSettings = openMicrophoneSettings }: VoiceServices) {
  const relay = new LiveRelay(connect, () => secrets.allowed, { ...LIVE_LIMITS, ...limits });
  let transcribing = false;
  /** Sound that is on its way to Google. */
  const sending = new Set<AbortController>();

  const key = (signal?: AbortSignal) => askedKey(secrets, 'google', signal);
  const report = (action: 'voice.live' | 'voice.transcribe', model: string, outcome: string, sent: boolean, tokens: TokenUsage, durationMs: number, errorCode?: string, reason?: string) => {
    try {
      if (sent) usage.record(action === 'voice.live' ? 'ask' : 'ingest', 'google', model, tokens, undefined, undefined, { durationMs, errorCode });
      audit?.({ actor: 'user', action, outcome });
      logger?.log(errorCode ? 'error' : 'info', 'ai', action, errorCode ? 'Voice request failed' : 'Voice request completed', { provider: 'google', model, latencyMs: durationMs, errorCode, reason });
    } catch {
      // A talk can end from a timer or a socket event, where nothing could handle this.
    }
  };

  /** One piece of sound to Google. Whoever calls this has the person's yes for exactly this sound. */
  const send = async (input: Omit<Parameters<typeof transcribe>[0], 'apiKey'>, cancelled?: AbortSignal) => {
    const started = Date.now();
    const here = new AbortController();
    const signal = cancelled ? AbortSignal.any([cancelled, here.signal]) : here.signal;
    sending.add(here);
    let sent = false;
    let tokens: TokenUsage = {};
    let errorCode: string | undefined;
    try {
      const apiKey = await key(signal);
      if (signal.aborted) throw new LumenError('cancelled', 499);
      if (!secrets.allowed) throw new LumenError('project_stays_here', 409);
      sent = true;
      left?.('google');
      return await transcribe({ apiKey, ...input }, (value) => { tokens = value; }, fetch, signal);
    } catch (failure) {
      const error = here.signal.aborted ? new LumenError('voice_stays_here', 409) : failure;
      errorCode = generationErrorCode(error);
      throw error;
    } finally {
      sending.delete(here);
      report('voice.transcribe', TRANSCRIBE_MODEL, errorCode ?? 'accepted', sent, tokens, Date.now() - started, errorCode);
    }
  };

  const routes: Route[] = [
    {
      method: 'POST', path: '/api/voice/transcribe', bodyLimit: encodedSize(TRANSCRIBE_MAX_BYTES) + 1_024,
      handle: async ({ body, signal }) => {
        const input = valid(transcribeSchema, body);
        if (transcribing) throw new LumenError('voice_busy', 409);
        transcribing = true;
        try {
          return { text: await send(input, signal) };
        } finally {
          transcribing = false;
        }
      },
    },
    {
      method: 'POST', path: '/api/voice/live',
      handle: async ({ body, signal }) => {
        const { chat, voice, style, ...given } = valid(liveSchema, body);
        // Refused before the key is read, whatever the page shows.
        if (style === 'natural' && !natural) throw new LumenError('invalid_request');
        if (style === 'natural' && !(records && nearbyAgreed(records.store))) throw new LumenError('voice_nearby_required', 409);
        // Google made that model for English.
        const language = style === 'natural' ? 'en' : given.language;
        const stream = await relay.start(async () => {
          // Refused before the key is read when the switch is off, whatever the page thinks.
          const prepare = () => {
            if (!chat) return undefined;
            if (!records) throw new LumenError('voice_records_off', 409);
            return new RecordTalk(records, { threadId: chat.id, observed: chat.observed, page: chat.page, locale: language, style });
          };
          prepare()?.close();
          const apiKey = await key(signal);
          if (!signal?.aborted) left?.('google');
          // Made again after the wait for the key, in which the chat or the switch can change.
          const talk = prepare();
          return { options: { apiKey, voice, language, style, instruction: talk?.instruction ?? plainInstruction(language, style), tools: talk?.tools ?? [] }, records: talk };
        }, (talk) => {
          const ordinary = ['stopped', 'limit', 'idle', 'closed', 'changed', 'silent', 'here'].includes(talk.outcome);
          report('voice.live', talkModel(style), talk.outcome, talk.connected, talk.usage, talk.durationMs, ordinary ? undefined : talk.outcome, talk.reason);
        }, signal);
        return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
      },
    },
    {
      method: 'GET', path: '/api/voice/records',
      handle: () => { if (!records) throw new LumenError('not_found', 404); return { ...recordsState(records.store), natural }; },
    },
    {
      method: 'POST', path: '/api/voice/records', bodyLimit: 256,
      handle: ({ body }) => {
        const input = recordsSchema.safeParse(body);
        if (!records) throw new LumenError('not_found', 404);
        if (!input.success) throw new LumenError('invalid_request');
        const state = { ...setRecords(records.store, input.data), natural };
        audit?.({ actor: 'user', action: 'voice.records', outcome: state.on ? 'on' : 'off' });
        // Also a talk that is running in another window.
        if (!state.on) relay.withoutRecords();
        return state;
      },
    },
    {
      method: 'POST', path: '/api/voice/natural', bodyLimit: 256,
      handle: ({ body }) => {
        if (!records || !natural) throw new LumenError('not_found', 404);
        if (!nearbySchema.safeParse(body).success) throw new LumenError('invalid_request');
        const state = { ...agreeNearby(records.store), natural };
        audit?.({ actor: 'user', action: 'voice.natural', outcome: 'agreed' });
        return state;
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
    {
      method: 'POST', path: '/api/voice/microphone-settings', optionalBody: true, bodyLimit: 256,
      handle: async () => {
        if (await openSettings().catch(() => 1)) throw new LumenError('voice_settings_closed', 502);
        return { ok: true };
      },
    },
  ];
  if (speech) routes.push(...localSpeechRoutes(speech, { audit, logger }));
  return {
    routes, send, close: () => relay.close(),
    /** Nothing of the project may leave this Mac any more: a talk ends, and sound on its way to Google is stopped. */
    stayHere: () => {
      relay.stayHere();
      for (const request of sending) request.abort();
    },
  };
}

const JOB = 'speech';

/**
 * Speech to text on this computer. These routes hold no key and call no provider, so a
 * local choice that fails can only fail: using Google takes a new request with consent.
 */
function localSpeechRoutes(speech: LocalSpeech, { audit, logger }: Pick<VoiceServices, 'audit' | 'logger'>): Route[] {
  const { jobs } = speech;
  /** The model of the latest download, however it ended. */
  let fetched: string | undefined;
  const status = () => ({ ...speech.status(), job: jobs.status(JOB), jobModel: fetched });
  return [
    { method: 'GET', path: '/api/voice/local', handle: status },
    {
      method: 'POST', path: '/api/voice/local',
      handle: ({ body }) => {
        if (body.consent !== true) throw new LumenError('local_consent_required', 409);
        if (!speech.status().models.some((model) => model.id === body.model)) throw new LumenError('voice_local_model', 404);
        jobs.start(JOB, (job) => speech.download(body.model, job), { phase: 'preparing' });
        fetched = String(body.model);
        return status();
      },
    },
    { method: 'DELETE', path: '/api/voice/local/download', handle: () => { jobs.cancel(JOB); return status(); } },
    {
      method: 'DELETE', path: '/api/voice/local/models/:id',
      handle: async ({ params }) => {
        if (jobs.status(JOB).state === 'working') throw new LumenError('local_job_busy', 409);
        await speech.remove(params.id);
        audit?.({ actor: 'user', action: 'voice.local_removed', outcome: 'accepted', entity: params.id });
        return status();
      },
    },
    {
      method: 'POST', path: '/api/voice/local/transcribe', bodyLimit: encodedSize(TRANSCRIBE_MAX_BYTES) + 1_024,
      handle: async ({ body, signal }) => {
        const { model, audio, style, language } = parsed(localSchema, body);
        const started = Date.now();
        let errorCode: string | undefined;
        try {
          const text = await speech.transcribe(model, wavSamples(Buffer.from(audio, 'base64')), { style, language }, signal);
          return { text: redactStoredText(text) };
        } catch (error) {
          errorCode = generationErrorCode(error);
          throw error;
        } finally {
          audit?.({ actor: 'user', action: 'voice.transcribe_local', outcome: errorCode ?? 'accepted' });
          logger?.log(errorCode ? 'error' : 'info', 'ai', 'voice.transcribe_local', errorCode ? 'Voice request failed' : 'Voice request completed',
            // Only a name Lumen knows: a request can hold any text here.
            { provider: 'local', model: speechModel(model)?.id ?? 'unknown', latencyMs: Date.now() - started, errorCode });
        }
      },
    },
  ];
}
