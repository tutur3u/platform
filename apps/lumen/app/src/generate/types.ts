import type { Field, RecordData } from '../domain/fields';
import type { ReportUsage } from './ai-logging';

export const LOCALES = ['en', 'vi'] as const;
export type Locale = (typeof LOCALES)[number];

export interface GenerateInput {
  instruction: string;
  collectionName: string;
  fields: Field[];
  count: number;
  locale: Locale;
  model: string;
  signal: AbortSignal;
  onUsage?: ReportUsage;
  /** Records the user chose to send with the request, such as "more like this". */
  examples?: RecordData[];
}

/** A conversation for a plain text answer. */
export interface TextInput {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  signal: AbortSignal;
  onUsage?: ReportUsage;
  onDelta?: (text: string) => void;
  onSummary?: (text: string, reasoningTokens?: number) => void;
  maxOutputTokens?: number;
}

/** A source of records. Everything it returns is treated as untrusted data. */
export interface Generator {
  id: string;
  label: string;
  /** Empty when the generator has no default: the model is chosen from those it lists. */
  defaultModel: string;
  /** A model server on this computer or the local network, which takes no key. */
  local?: boolean;
  ready(): Promise<boolean>;
  /**
   * Gets what a run with `model` needs before the run takes the generation slot,
   * such as an API key, and returns the run. A generator without it needs nothing.
   */
  prepare?(model: string): Promise<(input: GenerateInput) => Promise<unknown[]>>;
  generate(input: GenerateInput): Promise<unknown[]>;
  prepareStream?(model: string): Promise<GenerateStream>;
  stream?: GenerateStream;
  /** Like `prepare`, for a plain text answer. A generator without it cannot answer questions. */
  prepareText?(model: string): Promise<(input: TextInput) => Promise<string>>;
}

export interface StreamRecords {
  /** True when the record was accepted into the preview. */
  add(item: unknown): boolean;
  /** A repair may replace an entirely invalid candidate list. */
  reset(): void;
}

export type GenerateStream = (input: GenerateInput, output: StreamRecords) => Promise<void>;
