import { z } from 'zod';
import { LumenError } from '../errors';
import { failedAt, liveFailure } from './live-failure';

/**
 * What a talk understands, whatever connection it runs on. The rest of Lumen sees only these. To go back to Google's
 * older connection (BidiGenerateContent), write a `LiveConnector` that turns its messages into them.
 */
export type LiveMessage =
  /** Base64 PCM at `LIVE_OUTPUT_RATE`. */
  | { type: 'audio'; data: string; /** Sound with the same name is one piece. Each reply is a new one. */ stream?: string }
  /** A piece of what was heard or said. Pieces with the same id belong together. */
  | { type: 'speech'; id: string; role: 'user' | 'model'; text: string; state: 'start' | 'more' | 'stop' }
  | { type: 'interrupted' }
  /** The reply is complete, with everything it looked up. */
  | { type: 'idle' }
  | { type: 'call'; id: string; name: string; input: Record<string, unknown> }
  /** `whole`: everything so far, not only what is new. Google sends it like that for both ways to talk. */
  | { type: 'usage'; usage: TalkUsage; whole?: true }
  /** Google is about to close this connection. A connector that can take the session up again keeps this to itself. */
  | { type: 'leaving' }
  /** The connection was lost and is being taken up again, or is back. */
  | { type: 'link'; up: boolean }
  | { type: 'ended' }
  | { type: 'failed'; code: string; reason?: string };

/** Tokens by kind, because each has its own price. `cached` ones are part of `in`. */
export interface TalkUsage { textIn: number; audioIn: number; cachedText: number; cachedAudio: number; textOut: number; audioOut: number }

const amount = z.number().nonnegative().max(1e9).optional();
const byKind = z.array(z.looseObject({ modality: z.string().optional(), tokens: amount })).optional();
const usageSchema = z.looseObject({
  total_input_tokens: amount, total_output_tokens: amount, total_cached_tokens: amount, total_thought_tokens: amount, total_tool_use_tokens: amount,
  input_tokens_by_modality: byKind, output_tokens_by_modality: byKind, cached_tokens_by_modality: byKind,
});

/** Without a split by kind everything counts as sound, which costs more, so an estimate is never too low because of it. */
function split(list: z.infer<typeof byKind>, total: number | undefined): [text: number, audio: number] {
  if (!list?.length) return [0, total ?? 0];
  const text = list.filter(({ modality }) => modality?.toLowerCase() === 'text').reduce((sum, { tokens = 0 }) => sum + tokens, 0);
  const all = list.reduce((sum, { tokens = 0 }) => sum + tokens, 0);
  return [text, all - text];
}

function talkUsage(value: z.infer<typeof usageSchema>): TalkUsage {
  const [textIn, audioIn] = split(value.input_tokens_by_modality, value.total_input_tokens);
  const [textOut, audioOut] = split(value.output_tokens_by_modality, value.total_output_tokens);
  // What was kept is only taken off when Google says which kind it was.
  const [cachedText, cachedAudio] = value.cached_tokens_by_modality?.length ? split(value.cached_tokens_by_modality, 0) : [0, 0];
  return { textIn: textIn + (value.total_tool_use_tokens ?? 0), audioIn, cachedText, cachedAudio, textOut: textOut + (value.total_thought_tokens ?? 0), audioOut };
}

const id = z.string().min(1).max(500);
const speaker = z.enum(['user', 'model']).optional();
/** Every event Lumen reads, with what it needs of it. Other fields are let through and never looked at. */
const EVENTS = {
  'output.audio.append': z.looseObject({ data: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/), stream_id: id.optional() }),
  'output.transcript.start': z.looseObject({ transcript_id: id, source: speaker }),
  'output.transcript.delta': z.looseObject({ transcript_id: id, source: speaker, transcription_type: z.string().optional(), text: z.string().max(20_000).optional() }),
  'output.transcript.stop': z.looseObject({ transcript_id: id, source: speaker }),
  'interaction.status_update': z.looseObject({ status: z.string().max(100), usage: usageSchema.optional() }),
  function_call: z.looseObject({ call_id: id, name: z.string().max(200), arguments: z.record(z.string(), z.unknown()).nullish() }),
  usage_update: z.looseObject({ usage: usageSchema.optional() }),
  error: z.looseObject({ error: z.looseObject({ code: z.union([z.string(), z.number()]).optional(), message: z.string().optional() }).optional() }),
} as const;
/** Known, and nothing to do. Google asks clients to pass over `step.*` too. */
const QUIET = new Set(['interaction.created', 'interaction.connected', 'output.audio.start', 'output.audio.stop']);
const ENDED = new Set(['interaction.completed', 'interaction.cancelled', 'interaction.canceled']);

export const eventType = (event: unknown) => {
  const type = (event as { event_type?: unknown } | null)?.event_type;
  return typeof type === 'string' ? type : '';
};

/**
 * Turns Google's events into Lumen's messages. This API can still change, so an event Lumen doesn't know, or one that
 * lacks what it needs, ends the talk instead of being guessed at.
 */
export function wireReader() {
  const speakers = new Map<string, 'user' | 'model'>();
  const parse = <K extends keyof typeof EVENTS>(type: K, event: unknown) => {
    const result = EVENTS[type].safeParse(event);
    if (!result.success) throw new LumenError('voice_protocol', 502);
    return result.data as z.infer<(typeof EVENTS)[K]>;
  };
  return (event: unknown): LiveMessage[] => {
    const type = eventType(event);
    if (QUIET.has(type) || type.startsWith('step.')) return [];
    if (ENDED.has(type)) return [{ type: 'ended' }];
    switch (type) {
      case 'output.audio.append': {
        const { data, stream_id: stream } = parse(type, event);
        // The first piece can be empty.
        return data.length > 8 ? [{ type: 'audio', data, ...(stream ? { stream } : {}) }] : [];
      }
      case 'output.transcript.start':
      case 'output.transcript.delta':
      case 'output.transcript.stop': {
        const piece = parse(type, event);
        const role = piece.source ?? speakers.get(piece.transcript_id) ?? 'model';
        if (type === 'output.transcript.stop') speakers.delete(piece.transcript_id);
        else speakers.set(piece.transcript_id, role);
        const { transcription_type: kind, text } = piece as { transcription_type?: string; text?: string };
        const state = type === 'output.transcript.start' ? 'start' : type === 'output.transcript.stop' ? 'stop' : 'more';
        // A guess that a final text will replace.
        if (state === 'more' && (kind === 'interim' || !text)) return [];
        return [{ type: 'speech', id: piece.transcript_id, role, text: state === 'more' ? text! : '', state }];
      }
      case 'output.interrupted': return [{ type: 'interrupted' }];
      case 'interaction.status_update': {
        const { status, usage } = parse(type, event);
        // Google's pages say this only of the natural model, but both report their use here, and always all of it.
        return [...(usage ? [{ type: 'usage' as const, usage: talkUsage(usage), whole: true as const }] : []),
          ...(status === 'idle' ? [{ type: 'idle' as const }] : status === 'failed' ? [{ type: 'failed' as const, code: 'provider_error', reason: failedAt('talk', status) }]
            : status === 'completed' || status === 'cancelled' ? [{ type: 'ended' as const }] : [])];
      }
      case 'function_call': {
        const call = parse(type, event);
        return [{ type: 'call', id: call.call_id, name: call.name, input: call.arguments ?? {} }];
      }
      case 'usage_update': {
        const { usage } = parse(type, event);
        return usage ? [{ type: 'usage', usage: talkUsage(usage) }] : [];
      }
      case 'interaction.requires_reconnection': return [{ type: 'leaving' }];
      case 'error': {
        const { error } = parse(type, event);
        // Google's words stop here: only a code goes on.
        return [{ type: 'failed', code: liveFailure(`${error?.code ?? ''} ${error?.message ?? ''}`), reason: failedAt('talk', error?.code) }];
      }
      default: throw new LumenError('voice_protocol', 502);
    }
  };
}
