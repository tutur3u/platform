import { GEMMA } from '../embeddings/gemma-config';
import type { ModelPurpose } from './catalog';
import type { Measured } from './memory-fit';

/** The exact download name and its size with the vision file, for each app that runs models. */
type Build = readonly [id: string, sizeBytes: number];

export interface RecommendedModel {
  name: string;
  /** Jobs it did well enough at in our own test, or was made for. */
  jobs: readonly ModelPurpose[];
  lmstudio?: Build;
  ollama?: Build;
  /** The first Ollama version that runs it, where Lumen installs an older one. */
  ollamaFrom?: string;
  /** Set together with it on LM Studio. */
  context?: number;
  reasoning?: 'off' | 'low';
  /** Lumen's own test, always run in LM Studio. Leave it out for a model that has not been tested. */
  test?: {
    date: string;
    /** The computer it ran on, as shown to people. */
    on: string;
    /** How the tested file stores its weights, as LM Studio names it. */
    build: string;
    /** Each pair is how many went well, then how many there were. */
    answers: readonly [number, number];
    vietnamese: readonly [number, number];
    /** Passes in which it could write the background summary of someone's records. */
    background: readonly [number, number];
    firstWordSeconds: number;
    /**
     * With the vision file and LM Studio's prompt cache off, as when Lumen starts it. The Gemma and Muse Glimmer
     * figures were measured without their vision files.
     */
    memory: Measured;
  };
  /**
   * The least memory a computer needs before this one is suggested, so it fits beside other apps. LM Studio
   * allowed 4.01 GB on an 18 GB Mac in everyday use. The limit is our judgement, not a measurement.
   */
  computerGb?: number;
  /** It answers well after a long wait, so it is shown below the picks with that wait and is never one itself. */
  slow?: true;
  /** A known problem. A model with one is not recommended. */
  problem?: string;
}

/** When someone last compared this list with what is available. */
export const CHECKED_ON = '2026-12-24';

/**
 * What Lumen recommends, the first choice first. Update figures, builds and dates here only: the page and the
 * choice for each computer follow from this list.
 */
export const RECOMMENDED_MODELS: readonly RecommendedModel[] = [
  {
    name: 'Qwen 4 35B', jobs: ['generate', 'ask'],
    lmstudio: ['qwen/qwen4-35b-a3b', 36_980_000_000], ollama: ['qwen4:35b-a3b', 36_981_025_364],
    context: 32_768, reasoning: 'off',
    test: {
      date: '2026-12-22', on: 'Mac Studio', build: 'Q4_K_M', answers: [41, 44], vietnamese: [20, 22], background: [3, 3], firstWordSeconds: 7,
      memory: { context: 32_768, loadBytes: 39_300_000_000, peakBytes: 39_900_000_000 },
    },
  },
  {
    name: 'Qwen 3.5 9B', jobs: ['generate', 'ask'], computerGb: 24,
    lmstudio: ['qwen/qwen3.5-9b', 6_550_000_000], ollama: ['qwen3.5:9b', 6_550_825_550],
    context: 8_192, reasoning: 'off',
    test: {
      date: '2026-12-22', on: 'Mac Studio', build: 'Q4_K_M', answers: [40, 44], vietnamese: [20, 22], background: [3, 3], firstWordSeconds: 3.6,
      memory: { context: 8_192, loadBytes: 7_700_000_000, peakBytes: 8_900_000_000 },
    },
  },
  {
    name: 'Qwen 3.5 4B', jobs: ['generate', 'ask'],
    lmstudio: ['qwen/qwen3.5-4b', 3_400_000_000], ollama: ['qwen3.5:4b', 3_324_173_757],
    context: 8_192, reasoning: 'off',
    test: {
      date: '2026-12-22', on: 'Mac Studio', build: 'Q4_K_M', answers: [39, 44], vietnamese: [19, 22], background: [4, 4], firstWordSeconds: 2.3,
      // With LM Studio's own prompt cache on, it grew to 13.7 GB over 60 requests.
      memory: { context: 8_192, loadBytes: 4_040_000_000, peakBytes: 5_800_000_000 },
    },
  },
  {
    name: 'Gemma 4 E4B', jobs: ['generate', 'ask'],
    lmstudio: ['google/gemma-4-e4b-qat', 6_100_000_000], ollama: ['gemma4:e4b-it-qat', 6_146_501_256],
    context: 8_192, reasoning: 'off',
    test: {
      date: '2026-12-22', on: 'Mac Studio', build: 'Q4_0', answers: [40, 44], vietnamese: [19, 22], background: [4, 4], firstWordSeconds: 1.4,
      memory: { context: 8_192, loadBytes: 5_800_000_000, peakBytes: 6_600_000_000 },
    },
  },
  {
    name: 'Muse Glimmer 1.5 30B', jobs: ['generate', 'ask'], slow: true,
    lmstudio: ['meta/muse-glimmer-1.5', 17_400_000_000], ollama: ['muse-glimmer-1.5:30b', 19_234_564_456], ollamaFrom: '0.40.25',
    context: 32_768, reasoning: 'low',
    test: {
      date: '2026-12-22', on: 'Mac Studio', build: 'Q4_K', answers: [41, 44], vietnamese: [20, 22], background: [3, 3], firstWordSeconds: 31.4,
      memory: { context: 32_768, loadBytes: 18_500_000_000, peakBytes: 26_300_000_000 },
    },
  },
  { name: GEMMA.name, jobs: ['embeddings'], lmstudio: [GEMMA.lmstudio, GEMMA.artifact.bytes], ollama: [GEMMA.ollama, GEMMA.ollamaBytes] },
  { name: 'Nomic Embed Text', jobs: ['embeddings'], lmstudio: ['nomic-ai/nomic-embed-text-v1.5-GGUF', 146_000_000], ollama: ['nomic-embed-text', 274_000_000] },
];
