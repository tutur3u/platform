import type { Artifact } from '../local-ai/download';

/**
 * Speech models that run on this computer, and the engine that runs them. Every file is
 * pinned to one published revision and checked against its size and SHA-256.
 */
export const SPEECH_MODELS = [
  {
    id: 'cohere-transcribe-2-nano',
    name: 'Cohere Transcribe 2 Nano',
    source: 'https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano',
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    artifact: {
      url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/e964315c3683c5c767418452ccce0819f455ac11/cohere-transcribe-2.0-nano-Q4_K_M.gguf',
      bytes: 334_728_224,
      digest: '96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81',
    },
  },
  {
    id: 'cohere-transcribe-2',
    name: 'Cohere Transcribe 2',
    source: 'https://huggingface.co/CohereLabs/cohere-transcribe-2.0',
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    artifact: {
      url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-gguf/resolve/c5ee570b152bafdede71a08da15a10526d889209/cohere-transcribe-2.0-Q4_K_M.gguf',
      bytes: 1_404_711_296,
      digest: '27ce7f9d9a69bf00353e8d69a17a4a79f070fad993a3e836ab76514589da8890',
    },
  },
] as const satisfies readonly { id: string; name: string; source: string; license: string; artifact: Artifact }[];

export type SpeechModel = (typeof SPEECH_MODELS)[number];
export type SpeechModelId = SpeechModel['id'];

export const speechModel = (id: unknown): SpeechModel | undefined => SPEECH_MODELS.find((model) => model.id === id);

/** transcribe.cpp, MIT. A copy that carries it has it signed with the app; a source installation downloads it. */
export { default as SPEECH_ENGINE } from './speech-engine.json';

/** Whether this version turns speech into text on this computer. While it is off, dictation uses Google and asks each time. */
export const LOCAL_SPEECH: boolean = false;

/** What the page shows about speech on this computer. */
export interface LocalSpeechStatus {
  /** False where the engine does not run: other systems, Intel Macs, and the plain command. */
  supported: boolean;
  /** In the installed app, where nobody has seen this work yet. */
  unchecked: boolean;
  models: { id: SpeechModelId; name: string; source: string; license: string; bytes: number; downloaded: boolean;
    /** Seconds this computer last took for a minute of speech. Missing until it was used here. */
    pace?: number }[];
}
