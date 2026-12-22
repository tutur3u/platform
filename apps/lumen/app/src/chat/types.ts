import type { AskSource } from '../generate/ask-context';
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
  | { type: 'done'; detail: ChatDetail };

export type ThinkingMode = 'standard' | 'summary' | 'research';

export interface ActivityStep {
  kind: 'history' | 'search' | 'context' | 'links' | 'outline' | 'answer' | 'citations' | 'complete';
  elapsedMs: number;
  count?: number;
}

export interface ChatActivity {
  mode: ThinkingMode;
  steps: ActivityStep[];
  outline?: string;
  summary?: string;
  reasoningTokens?: number;
}
