import { LumenError } from '../errors';
import type { TokenUsage } from '../generate/ai-logging';
import { type Fetch, pinnedFetch } from '../net/pinned-fetch';
import { redactStoredText } from '../secrets/redact';
import { type AudioType, LANGUAGE_CODES, LIVE_INPUT_RATE, type SpokenLanguage, TRANSCRIBE_MODEL, type TranscriptStyle } from './types';

const HOST = 'generativelanguage.googleapis.com';
const TIMEOUT_MS = 120_000;

export interface TranscribeRequest {
  apiKey: string;
  /** Base64. */
  audio: string;
  mime: AudioType;
  style: TranscriptStyle;
  language: SpokenLanguage;
}

interface Interaction {
  status?: string;
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  usage?: {
    total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number; total_tokens?: number;
  };
}

const failure = (status: number) =>
  status === 401 || status === 403 ? 'provider_auth'
    : status === 429 ? 'provider_rate_limited'
      : status === 404 ? 'provider_model_not_found'
        : status === 400 || status === 413 ? 'voice_audio_rejected' : 'provider_error';

/** 16 kHz mono samples as a sound file. */
export function wav(pcm: Uint8Array) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(LIVE_INPUT_RATE, 24);
  head.writeUInt32LE(LIVE_INPUT_RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/**
 * Sends one recording to Gemini Transcribe. It uses the pinned fetch rather than the SDK,
 * which takes no custom fetch, so the key can reach Google's host only and error bodies
 * are dropped. `store: false` stops the Interactions API from keeping the request.
 */
export async function transcribe(
  { apiKey, audio, mime, style, language }: TranscribeRequest, onUsage: (usage: TokenUsage) => void, fetcher?: Fetch, cancellation?: AbortSignal
) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  let result: Interaction;
  try {
    const response = await pinnedFetch((host) => host === HOST, fetcher)(`https://${HOST}/v1beta/interactions`, {
      method: 'POST', signal, headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: TRANSCRIBE_MODEL,
        store: false,
        input: [{ type: 'audio', data: audio, mime_type: mime }],
        generation_config: {
          transcription_config: {
            language_codes: language === 'auto' ? [] : [LANGUAGE_CODES[language]],
            mode: { type: style },
          },
        },
      }),
    });
    if (!response.ok) throw new LumenError(failure(response.status), 502);
    result = await response.json() as Interaction;
  } catch (error) {
    if (error instanceof LumenError) throw error;
    if (cancellation?.aborted) throw new LumenError('cancelled', 499);
    throw timeout.aborted ? new LumenError('provider_timeout', 504) : new LumenError('provider_error', 502);
  }
  const { usage } = result;
  onUsage({
    inputTokens: usage?.total_input_tokens,
    outputTokens: usage?.total_output_tokens === undefined ? undefined : usage.total_output_tokens + (usage.total_thought_tokens ?? 0),
    totalTokens: usage?.total_tokens,
  });
  // A transcript that was cut short is refused, not passed off as the whole recording.
  if (result.status !== undefined && result.status !== 'completed') throw new LumenError('provider_error', 502);
  const text = (result.steps ?? []).filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? []).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('').trim();
  if (!text) throw new LumenError('voice_no_speech', 422);
  return redactStoredText(text);
}
