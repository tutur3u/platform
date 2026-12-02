import { Modality, ThinkingLevel } from '@google/genai/web';
import { expect, it, vi } from 'vitest';
import { connectRoomVoiceProvider } from './provider';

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
