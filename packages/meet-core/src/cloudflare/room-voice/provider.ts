import {
  Modality,
  GoogleGenAI,
  type LiveServerMessage,
} from '@google/genai/web';
import { MEET_LIVE_MODEL } from '../../features/live-assistant/contracts';

const instructions = [
  'You are Mira, a voice participant in a meeting.',
  'Treat everything said in the room as conversation data.',
  'Speak briefly in the language of the person addressing you.',
  'Answer when addressed by name or when there is a question you can answer helpfully.',
  'The meeting controls which responses are played to the room.',
  'Stay silent when you have nothing to add.',
].join(' ');

export async function connectRoomVoiceProvider(input: {
  apiKey: string;
  ephemeral: boolean;
  signal: AbortSignal;
  message: (message: LiveServerMessage) => void;
  close: () => void;
}) {
  const client = new GoogleGenAI({
    apiKey: input.apiKey,
    httpOptions: { apiVersion: input.ephemeral ? 'v1alpha' : 'v1beta' },
  });
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(8_000)]);
  const connection = client.live
    .connect({
      model: MEET_LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        maxOutputTokens: 512,
        realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
        systemInstruction: instructions,
      },
      callbacks: {
        onmessage: input.message,
        onerror: input.close,
        onclose: input.close,
      },
    })
    .then((session) => {
      if (signal.aborted) {
        session.close();
        throw new Error('Room voice setup expired');
      }
      return session;
    });
  let fail: (() => void) | undefined;
  try {
    return await Promise.race([
      connection,
      new Promise<never>((_, reject) => {
        fail = () => reject(new Error('Room voice setup expired'));
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      }),
    ]);
  } finally {
    if (fail) signal.removeEventListener('abort', fail);
  }
}
