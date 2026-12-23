import type { ThinkingKind } from '../chat/types';
import type { Field, RecordData } from '../domain/fields';
import type { ContextRoom } from '../local-ai/context-room';
import type { KeyUse } from '../secrets/key-reads';
import type { ReportUsage } from './ai-logging';

/** The most characters of records sent with a question, unless the model has its own limit. */
export const ASK_CHARS = 40_000;

/** The most characters of an answer that are kept. No more than that is shown while it is written. */
export const ANSWER_CHARS = 20_000;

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
  /** Called right before sending, after any wait. It stops the request by throwing. */
  still?: () => void;
  onUsage?: ReportUsage;
  /** What day it is, for a request such as "tasks for next week". */
  today?: string;
  /** Records the user chose to send with the request, such as "more like this". */
  examples?: RecordData[];
}

/** A named JSON schema. The instructions still describe it, for models that never see the schema. */
export interface ReplyFormat { name: string; schema: Record<string, unknown> }

/** A small copy of a picture, without anything a camera wrote into it. */
export interface ModelPicture { mime: 'image/jpeg' | 'image/png'; data: Uint8Array }

/** A conversation for a plain text answer. */
export interface TextInput {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** What the last message shows. Only for a model that sees, and only after the person read who gets them. */
  pictures?: readonly ModelPicture[];
  /** How many leading messages are byte for byte the same as in the previous request of this chat, so a provider can read them again at a lower price. */
  stable?: number;
  /** One number per message, in the same order: how many characters at its start come back unchanged in the next request, 0 for none. */
  heads?: number[];
  signal: AbortSignal;
  /** Called right before sending, after any wait. It stops the request by throwing. */
  still?: () => void;
  onUsage?: ReportUsage;
  onDelta?: (text: string) => void;
  /** The model produced its first token, visible or not. */
  onStart?: () => void;
  onSummary?: (text: string, reasoningTokens?: number) => void;
  /** The next piece of what the model thinks: all of it from a model on this computer, a provider's own summary from others. */
  onThinking?: (text: string, kind: ThinkingKind) => void;
  maxOutputTokens?: number;
  /** A second try after a reply that ran out of room. */
  moreRoom?: boolean;
  /** Little thinking is enough. A local server follows the person's own setting instead. */
  effort?: 'low';
  /** A program reads the reply, so half of it is a failure. */
  whole?: boolean;
  /** The JSON the reply must be. A local server holds the model to it, where a small one could lose the format. */
  format?: ReplyFormat;
  /** An answer someone reads, so their own instructions and length for this model apply. */
  answer?: boolean;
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
  /** Whether the system is asking the person for this provider's saved key right now. */
  asking?(): boolean;
  /** Whether background work would first have to ask for a saved key, which it never does. */
  waits?(): boolean;
  /** Whether the saved key it used was removed. */
  keyRemoved?(): boolean;
  /**
   * Gets what a run with `model` needs before the run takes the generation slot,
   * such as an API key, and returns the run. A generator without it needs nothing.
   */
  prepare?(model: string): Promise<(input: GenerateInput) => Promise<unknown[]>>;
  generate(input: GenerateInput): Promise<unknown[]>;
  prepareStream?(model: string): Promise<GenerateStream>;
  stream?: GenerateStream;
  /** Like `prepare`, for a plain text answer. A generator without it cannot answer questions. */
  prepareText?(model: string, use?: KeyUse): Promise<(input: TextInput) => Promise<string>>;
  /** What fits in the model's context window, loading it first if needed. Undefined when it is not known. */
  room?(model: string, signal: AbortSignal): Promise<ContextRoom | undefined>;
  /** Whether a model on this computer or the network can look at pictures. It asks the server and loads nothing. */
  sees?(model: string): Promise<boolean>;
  /** How large the file of a model on this computer is, without loading it. Undefined when its server does not say. */
  bytes?(model: string): Promise<number | undefined>;
}

export interface StreamRecords {
  /** True when the record was accepted into the preview. */
  add(item: unknown): boolean;
  /** A repair may replace an entirely invalid candidate list. */
  reset(): void;
}

export type GenerateStream = (input: GenerateInput, output: StreamRecords) => Promise<void>;

export interface GenerateRequest {
  collectionId: string;
  provider: string;
  model?: string;
  instruction: string;
  count: number;
  locale?: string;
  /** Return the records for review instead of saving them. */
  preview?: boolean;
  includeUsage?: boolean;
  /** Records the user chose to send along, such as for "more like this" or a rewrite. */
  examples?: unknown;
}
