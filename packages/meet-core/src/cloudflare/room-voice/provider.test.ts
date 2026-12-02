import { Modality, ThinkingLevel } from '@google/genai/web';
import { MIRA_LIVE_VOICE } from '@tuturuuu/utils/mira-live-profile';
import { expect, it, vi } from 'vitest';
import { connectRoomVoiceProvider, roomVoiceInstructions } from './provider';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
}));

vi.mock('@google/genai/web', async (load) => {
  const actual = await load<typeof import('@google/genai/web')>();
  return {
    ...actual,
    GoogleGenAI: class {
      live = { connect: mocks.connect };
    },
  };
});

it('waits for setupComplete and configures Aoede voice with minimal thinking', async () => {
  const close = vi.fn();
  const sendRealtimeInput = vi.fn();
  let callbacks:
    | {
        onmessage?: (message: unknown) => void;
        onerror?: () => void;
        onclose?: () => void;
      }
    | undefined;
  let capturedConfig: Record<string, unknown> | undefined;
  mocks.connect.mockImplementationOnce(
    async (params: {
      config: Record<string, unknown>;
      callbacks: typeof callbacks;
    }) => {
      capturedConfig = params.config;
      callbacks = params.callbacks;
      return { close, sendRealtimeInput };
    }
  );

  let resolved = false;
  const pending = connectRoomVoiceProvider({
    apiKey: 'synthetic-key',
    ephemeral: false,
    signal: new AbortController().signal,
    message: vi.fn(),
    close: vi.fn(),
  }).then((session) => {
    resolved = true;
    return session;
  });

  await Promise.resolve();
  await Promise.resolve();
  expect(resolved).toBe(false);
  expect(capturedConfig).toMatchObject({
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
    },
    thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
  });

  callbacks?.onmessage?.({ setupComplete: {} });
  const session = await pending;
  expect(resolved).toBe(true);
  expect(session.close).toBe(close);
});

it('pins a Vietnamese room to Vietnamese speech and transcripts', async () => {
  let config: Record<string, unknown> | undefined;
  let ready: ((message: unknown) => void) | undefined;
  mocks.connect.mockImplementationOnce(
    async (params: {
      config: Record<string, unknown>;
      callbacks: { onmessage: (message: unknown) => void };
    }) => {
      config = params.config;
      ready = params.callbacks.onmessage;
      return { close: vi.fn(), sendRealtimeInput: vi.fn() };
    }
  );
  const pending = connectRoomVoiceProvider({
    apiKey: 'synthetic-key',
    ephemeral: false,
    language: 'vi-VN',
    signal: new AbortController().signal,
    message: vi.fn(),
    close: vi.fn(),
  });
  await Promise.resolve();
  await Promise.resolve();
  ready?.({ setupComplete: {} });
  await pending;
  expect(config?.systemInstruction).toContain(
    'Meeting language: Vietnamese (vi-VN)'
  );
  expect(config?.systemInstruction).toContain('RESPOND IN VIETNAMESE');
  expect(config?.systemInstruction).toContain(MIRA_LIVE_VOICE.guidance);
  expect(config?.systemInstruction).not.toContain(
    'language of the person addressing you'
  );
  expect(config?.inputAudioTranscription).toEqual({ languageCodes: ['vi-VN'] });
  expect(config?.outputAudioTranscription).toEqual({
    languageCodes: ['vi-VN'],
  });
  // Native-audio Live models reject an explicit speech language code.
  expect(config?.speechConfig).not.toHaveProperty('languageCode');
});

it('keeps tickets minted before the language setting in English', () => {
  expect(roomVoiceInstructions()).toContain('Meeting language: English');
  expect(roomVoiceInstructions()).toContain(MIRA_LIVE_VOICE.guidance);
  expect(roomVoiceInstructions('not-a-language')).toContain(
    'Meeting language: English'
  );
});
