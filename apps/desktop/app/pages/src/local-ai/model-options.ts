/** How the runtime holds the model in memory. Changing one loads the model again. */
export interface LoadSettings {
  contextLength?: number;
  /** Share of the model on the GPU, from 0 to 1. */
  gpu?: number;
  /** Minutes without use before the model leaves memory. 0 keeps it there. */
  keepMinutes?: number;
}

/** Sent with each request. Nothing here loads the model again. */
export interface AnswerSettings {
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  repeatPenalty?: number;
  seed?: number;
  reasoning?: string;
  instructions?: string;
}

export type ModelSettings = LoadSettings & AnswerSettings;
export type ModelSetting = keyof ModelSettings;

export const LOAD_SETTINGS = ['contextLength', 'gpu', 'keepMinutes'] as const satisfies readonly ModelSetting[];

export const DEFAULT_CONTEXT = 32_768;
export const DEFAULT_KEEP_MINUTES = 60;
export const REASONING = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'on'] as const;
/** Models that think at their slowest level by default, and that answered questions over notes well with less. */
const LESS_REASONING: readonly [RegExp, string][] = [[/muse-glimmer/i, 'low']];

/** The level Lumen asks for until the person chooses one. Undefined leaves it to the model. */
export const defaultReasoning = (model: string, levels: readonly string[]) =>
  LESS_REASONING.find(([name, level]) => name.test(model) && levels.includes(level))?.[1];

export const INSTRUCTIONS_LENGTH = 4_000;

/** [least, most, whole numbers only] */
export const RANGES = {
  contextLength: [2_048, 10_485_760, true],
  gpu: [0, 1, false],
  keepMinutes: [0, 1_440, true],
  temperature: [0, 2, false],
  topP: [0.01, 1, false],
  topK: [1, 500, true],
  maxTokens: [64, 131_072, true],
  repeatPenalty: [0.5, 2, false],
  seed: [0, 2_147_483_647, true],
} as const satisfies Partial<Record<ModelSetting, readonly [number, number, boolean]>>;

/** What Settings shows for one model. */
export interface ModelSettingsView {
  model: string;
  settings: ModelSettings;
  /** Only what this runtime and model accept. */
  supported: ModelSetting[];
  reasoning: string[];
  reasoningDefault?: string;
  /** The context length in use, or the one the next load will use. */
  context?: number;
  maxContext?: number;
  sizeBytes?: number;
  loaded: boolean;
  /** About how many characters of notes go with a question. */
  notes?: number;
  defaults: { contextLength: number; keepMinutes: number; reasoning?: string };
}
