import type { LiveServerMessage } from '@google/genai/node';
import { LumenError } from '../errors';
import { LANGUAGE_CODES, LIVE_INPUT_RATE, LIVE_MODEL, type VoiceName } from './types';

export interface LiveOptions {
  apiKey: string;
  voice: VoiceName;
  language: keyof typeof LANGUAGE_CODES;
}

/** The parts of a Gemini Live server message the relay reads. */
export type LiveMessage = Pick<LiveServerMessage, 'serverContent' | 'usageMetadata' | 'goAway'>;

export interface LiveUpstream {
  sendAudio(base64: string): void;
  /** The microphone was muted: Gemini answers what it has heard so far. */
  endAudio(): void;
  close(): void;
}

export interface LiveCallbacks {
  onMessage(message: LiveMessage): void;
  /** `code` is set when the connection ended in a failure. */
  onClose(code?: string): void;
}

/** Resolves once Gemini has accepted the setup. Replaced in tests. */
export type LiveConnector = (options: LiveOptions, callbacks: LiveCallbacks) => Promise<LiveUpstream>;

const INSTRUCTION =
  'You are a voice assistant in Lumen, an app for personal structured data. Reply briefly, in the language the user speaks. ' +
  'You cannot see or change the user\'s Lumen data. If asked about it, say that Ask in the chat can search it.';

/**
 * Turns what Google gave as the reason into a code. The text itself is dropped: the
 * address of the connection, which an error can quote, holds the key.
 */
export function liveFailure(reason: string) {
  if (/api key (?:not valid|expired|invalid)|invalid api key|permission|unauthenticated|\b40[13]\b/i.test(reason)) return 'provider_auth';
  if (/quota|exhausted|rate limit|\b429\b/i.test(reason)) return 'provider_rate_limited';
  if (/not found|not supported for|\b404\b/i.test(reason)) return 'provider_model_not_found';
  return 'provider_error';
}

export function liveConfig({ voice, language }: Pick<LiveOptions, 'voice' | 'language'>) {
  return {
    speechConfig: {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
      languageCode: LANGUAGE_CODES[language],
    },
    systemInstruction: INSTRUCTION,
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}

export const connectGeminiLive: LiveConnector = async ({ apiKey, voice, language }, callbacks) => {
  // Loaded on first use: the SDK is large and most runs of Lumen never talk.
  const { GoogleGenAI, Modality } = await import('@google/genai/node');
  const client = new GoogleGenAI({
    apiKey,
    // Every value the SDK would otherwise read from the environment is fixed here, so
    // no variable can send the key to another host or API.
    enterprise: false,
    httpOptions: { baseUrl: 'https://generativelanguage.googleapis.com/', apiVersion: 'v1beta' },
  });
  try {
    const session = await client.live.connect({
      model: LIVE_MODEL,
      config: { responseModalities: [Modality.AUDIO], ...liveConfig({ voice, language }) },
      callbacks: {
        onmessage: (message) => callbacks.onMessage(message),
        // The close event that follows carries the reason.
        onerror: () => {},
        onclose: (event) => callbacks.onClose(event.code === 1000 ? undefined : liveFailure(event.reason ?? '')),
      },
    });
    return {
      sendAudio: (data) => session.sendRealtimeInput({ audio: { data, mimeType: `audio/pcm;rate=${LIVE_INPUT_RATE}` } }),
      endAudio: () => session.sendRealtimeInput({ audioStreamEnd: true }),
      close: () => session.close(),
    };
  } catch (error) {
    throw new LumenError(liveFailure(error instanceof Error ? error.message : ''), 502);
  }
};
