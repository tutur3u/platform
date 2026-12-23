import type { AskSource } from '../generate/ask-context';
import type { QuestionSearch } from '../embeddings/types';
import type { UsageCharge, UsageGroup } from '../usage/types';

export type ChatScope =
  | { kind: 'all' }
  | { kind: 'collections'; ids: string[] }
  | { kind: 'records'; ids: string[] };

export interface ChatThread {
  id: string;
  title: string;
  pinned: boolean;
  scope: ChatScope;
  provider: string | null;
  model: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChatTurn {
  id: string;
  question: string;
  answer: string;
  activity?: ChatActivity;
  /** IDs of replaced messages retained solely as undo targets. */
  priorReceipts?: { id: string; createdAt: number }[];
  /** Whether the server allows a fresh local scan of this message. */
  learnOnSend?: boolean;
  hasLearningReceipt?: boolean;
  sources: AskSource[];
  provider: string;
  model: string;
  usage?: UsageCharge;
  createdAt: number;
}

export interface ChatObservation {
  scope: ChatScope;
  studio: { id: string; updatedAt: number }[];
  latest: Pick<ChatTurn, 'id' | 'createdAt'> | null;
}

export interface ChatDetail {
  studio: ChatObservation['studio'];
  thread: ChatThread;
  turns: ChatTurn[];
  usage: UsageGroup;
}

export function observedChat({ thread, studio, turns }: ChatDetail): ChatObservation {
  const last = turns.at(-1);
  return { scope: thread.scope, studio, latest: last ? { id: last.id, createdAt: last.createdAt } : null };
}

export type ChatStreamEvent =
  | { type: 'step'; step: ActivityStep }
  | { type: 'delta'; text: string }
  /** The next piece of the model's thinking, before or between the words of its answer. */
  | { type: 'thinking'; text: string; kind: ThinkingKind }
  | { type: 'done'; detail: ChatDetail };

export type ThinkingMode = 'standard' | 'summary' | 'research';

/** All of what the model wrote while thinking, or a summary its provider made of it. */
export type ThinkingKind = 'full' | 'summary';

/** Only what the model or its provider returned. Absent when reasoning is off or nothing came back. */
export interface ChatThinking {
  text: string;
  kind: ThinkingKind;
  /** From the first piece of thinking to the first visible word. */
  ms: number;
}

export interface ActivityStep {
  kind: 'history' | 'search' | 'words' | 'context' | 'links' | 'left' | 'outline' | 'recall' | 'answer' | 'citations' | 'complete';
  elapsedMs: number;
  count?: number;
  /** What `count` was chosen from: on `context`, the records that were searched. */
  of?: number;
}

/** Measured around the model call that wrote the answer, not the search before it. */
export interface AnswerSpeed {
  /** Until the model produced anything, thinking included. Absent when the reply came in one piece. */
  startMs?: number;
  /** Until the first visible word. */
  wordMs?: number;
  totalMs: number;
  inputTokens?: number;
  outputTokens?: number;
  /** What the model can hold, when its server says. */
  contextTokens?: number;
}

export interface ChatActivity {
  mode: ThinkingMode;
  steps: ActivityStep[];
  outline?: string;
  summary?: string;
  thinking?: ChatThinking;
  reasoningTokens?: number;
  speed?: AnswerSpeed;
  /** How the records for the question were found. Absent when a person chose them. */
  search?: QuestionSearch;
}
